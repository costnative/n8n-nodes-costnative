import type {
	IDataObject,
	IHookFunctions,
	INode,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { randomUUID } from 'crypto';
import { NodeApiError, NodeConnectionTypes, NodeOperationError, sleep } from 'n8n-workflow';

import {
	CREDENTIAL_NAME,
	costnativeApiRequest,
	costnativeApiRequestUnlessNotFound,
} from '../shared/transport';
import { clock } from './clock';
import { isValidDelivery } from './signature';

// The signature covers the body's timestamp, the time Costnative sent this attempt. A delivery sent
// further from now than this is refused, so a recorded delivery cannot be replayed later; a retry
// carries a new timestamp, so it is not affected.
const MAX_DELIVERY_SKEW_MS = 5 * 60 * 1000;

// An instant with an explicit zone: one without would be read in this host's local time.
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// The channel name the API accepts is at most 200 characters.
const MAX_CHANNEL_NAME_LENGTH = 200;

// A channel write whose answer was lost is resent this many times, after 1, 2 and 4 seconds, as the
// SDKs resend theirs.
const MAX_RESENDS = 3;
const RESEND_BASE_DELAY_MS = 1_000;

// Statuses a proxy answers for an API it could not reach or that did not answer in time: the write
// may or may not have run.
const LOST_ANSWER_STATUSES = ['502', '503', '504'];

// Whether a request failed with no answer from the API: no HTTP status at all (a reset connection,
// a timeout), or a gateway's status. Any other status is the API's own final answer.
function answerWasLost(error: unknown): boolean {
	if (!(error instanceof NodeApiError)) {
		return false;
	}
	const status = error.httpCode ?? '';
	return !/^\d{3}$/.test(status) || LOST_ANSWER_STATUSES.includes(status);
}

// An update names what the channel is to be, so sending it twice does no harm. A 409 says that another
// request changed the channel at the same time and nothing was written.
function updateIsWorthResending(error: unknown): boolean {
	return answerWasLost(error) || (error instanceof NodeApiError && error.httpCode === '409');
}

async function resending<T>(
	node: INode,
	isWorthResending: (error: unknown) => boolean,
	send: () => Promise<T>,
): Promise<T> {
	for (let resend = 0; ; resend++) {
		try {
			return await send();
		} catch (error) {
			if (resend >= MAX_RESENDS || !isWorthResending(error)) {
				throw error instanceof NodeOperationError
					? error
					: new NodeApiError(node, error as JsonObject);
			}
			await sleep(RESEND_BASE_DELAY_MS * 2 ** resend);
		}
	}
}

function channelPath(channelId: string): string {
	return `/v1/notification-channels/${encodeURIComponent(channelId)}`;
}

// What the trigger remembers of its channel. It lies in the workflow's static data under the node's
// id, not in the node's own static data: n8n keeps that under the node's name, so a renamed trigger
// would lose its channel and make another, and the budget that names the first would tell nobody.
interface RememberedChannel extends IDataObject {
	channelId: string;
	signingSecret: string;
	webhookUrl: string;
	/** Set for a test listen in the editor, whose channel goes when the listening ends. */
	isTestListen?: boolean;
}

function memoryKey(this: IHookFunctions | IWebhookFunctions): string {
	return `costnativeTrigger:${this.getNode().id}`;
}

function remembered(
	this: IHookFunctions | IWebhookFunctions,
): Partial<RememberedChannel> | undefined {
	const memory = this.getWorkflowStaticData('global');
	return memory[memoryKey.call(this)] as Partial<RememberedChannel> | undefined;
}

// Always the whole object: n8n saves static data only when it sees a value set or deleted, and it
// does not see a change inside one that was set.
function remember(this: IHookFunctions, channel: Partial<RememberedChannel>): void {
	this.getWorkflowStaticData('global')[memoryKey.call(this)] = channel;
}

function forget(this: IHookFunctions): void {
	delete this.getWorkflowStaticData('global')[memoryKey.call(this)];
}

/** The address and the events the channel is to have, as the node is set now. */
function wantedSubscription(this: IHookFunctions): { url: string; eventTypes: string[] } {
	const url = this.getNodeWebhookUrl('default');
	if (url === undefined || url === '') {
		throw new NodeOperationError(this.getNode(), 'n8n has no webhook URL for this trigger');
	}
	const eventTypes = this.getNodeParameter('events', []) as string[];
	if (eventTypes.length === 0) {
		throw new NodeOperationError(this.getNode(), 'Choose at least one event');
	}
	return { url, eventTypes };
}

/** Changes the channel's webhook settings, and answers whether the channel still exists. */
async function updateChannel(
	this: IHookFunctions,
	channelId: string,
	body: IDataObject,
): Promise<boolean> {
	const channel = await resending(this.getNode(), updateIsWorthResending, () =>
		costnativeApiRequestUnlessNotFound.call(this, 'PATCH', channelPath(channelId), body),
	);
	return channel !== undefined;
}

/**
 * Whether the channel this trigger made before serves it now, brought to the node's address and events
 * where they differ. Budgets, alerts and workspaces name a channel by its id, so it is replaced only
 * where no update can repair it.
 */
async function keepsChannel(this: IHookFunctions): Promise<boolean> {
	const memory = remembered.call(this);
	if (typeof memory?.channelId !== 'string') {
		return false;
	}
	const { url, eventTypes } = wantedSubscription.call(this);
	const path = channelPath(memory.channelId);
	const channel = await costnativeApiRequestUnlessNotFound.call(this, 'GET', path);
	if (channel === undefined) {
		forget.call(this);
		return false;
	}
	// A channel whose secret was lost signs deliveries nothing here can verify, and a disabled one sends
	// nothing and cannot be enabled through the API.
	if (!memory.signingSecret || channel.isEnabled === false) {
		await costnativeApiRequestUnlessNotFound.call(this, 'DELETE', path);
		forget.call(this);
		return false;
	}
	// The API reads back only the host of the channel's address, so the one it was given is compared
	// from here.
	if (memory.webhookUrl === url && subscribesExactly(channel, eventTypes)) {
		return true;
	}
	if (!(await updateChannel.call(this, memory.channelId, { webhook: { url, eventTypes } }))) {
		forget.call(this);
		return false;
	}
	remember.call(this, { ...memory, webhookUrl: url });
	return true;
}

// Whether the channel as the API reads it back subscribes to exactly these events, in any order.
function subscribesExactly(channel: IDataObject, eventTypes: string[]): boolean {
	const webhook = channel.webhook as IDataObject | undefined;
	const subscribed = webhook?.eventTypes;
	if (!Array.isArray(subscribed)) {
		return false;
	}
	const stored = new Set(subscribed);
	const wanted = new Set(eventTypes);
	return stored.size === wanted.size && [...wanted].every((event) => stored.has(event));
}

// n8n keeps the request body as received in rawBody, a Buffer, or a string on some versions. Only
// those bytes are what Costnative signed; a re-serialised body is not, so anything else is refused.
function rawBodyOf(rawBody: unknown): Buffer | undefined {
	if (Buffer.isBuffer(rawBody)) {
		return rawBody;
	}
	if (typeof rawBody === 'string') {
		return Buffer.from(rawBody, 'utf8');
	}
	return undefined;
}

function parseBody(rawBody: Buffer): IDataObject | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawBody.toString('utf8'));
	} catch {
		return undefined;
	}
	return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
		? (parsed as IDataObject)
		: undefined;
}

function isFresh(timestamp: unknown, now: number): boolean {
	if (typeof timestamp !== 'string' || !INSTANT_PATTERN.test(timestamp)) {
		return false;
	}
	const sent = Date.parse(timestamp);
	return Number.isFinite(sent) && Math.abs(now - sent) <= MAX_DELIVERY_SKEW_MS;
}

// Answers the delivery without starting the workflow.
function respond(
	context: IWebhookFunctions,
	status: number,
	message: string,
): IWebhookResponseData {
	context.getResponseObject().status(status).send(message).end();
	return { noWebhookResponse: true };
}

export class CostnativeTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Costnative Trigger',
		name: 'costnativeTrigger',
		icon: { light: 'file:../../icons/costnative.svg', dark: 'file:../../icons/costnative.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when Costnative sends a subscribed state change',
		defaults: {
			name: 'Costnative Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: CREDENTIAL_NAME,
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Costnative sends events only to a public HTTPS address, so this n8n instance must be reachable on one. The credential needs an organization token that may create, view, update and delete notification channels.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: [],
				description: 'The events that start the workflow',
				options: [
					{
						name: 'Anomaly',
						value: 'anomaly',
						description: 'A cost anomaly is detected',
					},
					{
						name: 'Anomaly Status',
						value: 'anomaly_status',
						description: 'A cost anomaly is acknowledged, archived, ignored or reopened',
					},
					{
						name: 'Budget Threshold',
						value: 'budget_alert',
						description: 'A budget or one of its lines crosses a threshold',
					},
					{
						name: 'Commitment Ending',
						value: 'commitment_expiry',
						description: "A commitment enters a workspace's lead time before it ends",
					},
					{
						name: 'Connection Health',
						value: 'connection_health',
						description:
							'A provider connection changes health or sync outcome, or is disabled or enabled',
					},
					{
						name: 'Connection Imported',
						value: 'connection_imported',
						description: "A new provider connection's first import finishes",
					},
					{
						name: 'Connection Out of Date',
						value: 'connection_stale',
						description: "A provider connection's data falls behind its schedule",
					},
					{
						name: 'Cost Alert',
						value: 'cost_alert',
						description: 'A cost alert fires',
					},
					{
						name: 'Cost Alert Back to Normal',
						value: 'cost_alert_recovered',
						description: 'A cost alert that tells when it is back is within its threshold again',
					},
					{
						name: 'Credits Running Out',
						value: 'credit_runway',
						description: "A provider connection's credits run out, or a credit grant expires, within 30 days",
					},
					{
						name: 'Finding Status',
						value: 'savings_finding_status',
						description:
							'A savings finding is accepted, implemented, verified, declined, withdrawn or reopened',
					},
					{
						name: 'Subscription Status',
						value: 'subscription_status',
						description: 'The plan or the subscription status changes',
					},
					{
						name: 'Tracked Spend Above the Plan',
						value: 'tracked_spend_above_plan',
						description: "A completed month's tracked spend is above the plan",
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return await keepsChannel.call(this);
			},

			async create(this: IHookFunctions): Promise<boolean> {
				if (await keepsChannel.call(this)) {
					return true;
				}
				const { url, eventTypes } = wantedSubscription.call(this);
				const workflow = this.getWorkflow();
				const name = `n8n: ${workflow.name ?? workflow.id ?? 'workflow'}`.slice(
					0,
					MAX_CHANNEL_NAME_LENGTH,
				);

				// No secret is sent, so Costnative generates one and returns it in this answer only.
				const body = { name, webhook: { url, eventTypes } };
				// A create whose answer was lost may have made the channel, and only a resend under the
				// same key names it, answered without its secret, which is why the branch below deletes
				// it. Without the key the channel would be orphaned, delivering to this URL signed with a
				// secret n8n never saw.
				const headers = { 'Idempotency-Key': randomUUID() };
				const channel = await resending(this.getNode(), answerWasLost, () =>
					costnativeApiRequest.call(this, 'POST', '/v1/notification-channels', {}, body, headers),
				);

				if (typeof channel.id !== 'string' || channel.id === '') {
					throw new NodeOperationError(
						this.getNode(),
						'Costnative did not return the new webhook channel',
					);
				}
				const signingSecret = (channel.webhook as IDataObject | undefined)?.signingSecret;
				if (typeof signingSecret !== 'string' || signingSecret === '') {
					await costnativeApiRequestUnlessNotFound.call(this, 'DELETE', channelPath(channel.id));
					throw new NodeOperationError(
						this.getNode(),
						'Costnative did not return the signing secret of the new webhook channel',
					);
				}

				remember.call(this, {
					channelId: channel.id,
					signingSecret,
					webhookUrl: url,
					...(this.getActivationMode() === 'manual' ? { isTestListen: true } : {}),
				});
				return true;
			},

			// n8n calls this when a workflow is switched off, and also each time a new version of an active
			// one goes live, just before checkExists. The two look the same from here, so the channel stays
			// and only stops asking for events. The end of a test listen looks the same too, but for what
			// create remembered, and there each listen would leave a channel behind.
			async delete(this: IHookFunctions): Promise<boolean> {
				const memory = remembered.call(this);
				if (typeof memory?.channelId !== 'string') {
					return true;
				}
				if (memory.isTestListen === true) {
					// A channel someone already deleted in Costnative answers 404, which is the outcome
					// wanted here.
					await costnativeApiRequestUnlessNotFound.call(this, 'DELETE', channelPath(memory.channelId));
					forget.call(this);
				} else if (!(await updateChannel.call(this, memory.channelId, { webhook: { eventTypes: [] } }))) {
					forget.call(this);
				}
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const secret = remembered.call(this)?.signingSecret;
		const rawBody = rawBodyOf(req.rawBody);
		if (
			typeof secret !== 'string' ||
			secret === '' ||
			rawBody === undefined ||
			!isValidDelivery(rawBody, (name) => req.header(name), secret, clock.now())
		) {
			return respond(this, 401, 'Unauthorized');
		}

		const body = parseBody(rawBody);
		if (body === undefined) {
			return respond(this, 400, 'Bad Request');
		}
		if (!isFresh(body.timestamp, clock.now())) {
			return respond(this, 401, 'Unauthorized');
		}

		const events = this.getNodeParameter('events', []) as string[];
		if (typeof body.type !== 'string' || !events.includes(body.type)) {
			this.logger.warn(
				`Costnative sent ${JSON.stringify(body.type ?? null)}, which this trigger is not set to start on. Select it under Events to start the workflow.`,
			);
			return respond(this, 200, 'Ignored');
		}

		return {
			workflowData: [this.helpers.returnJsonArray(body)],
		};
	}
}
