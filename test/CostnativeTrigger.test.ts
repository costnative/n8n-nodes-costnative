import { createHmac } from 'node:crypto';
import type { IDataObject } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CostnativeTrigger } from '../nodes/CostnativeTrigger/CostnativeTrigger.node';
import { clock } from '../nodes/CostnativeTrigger/clock';
import { fullResponse, hookContext, webhookContext, type RecordedRequest } from './fakes';
import golden from './golden/delivery.json';

const SECRET = 'whsec_test_secret';
const CHANNEL_ID = 'app_AAAAAAAAAAAAAAAAAAAAAA';
// The address the hook context gives the trigger unless a case names another.
const WEBHOOK_URL = 'https://n8n.example.com/webhook/abc/webhook';

const delivery = {
	type: 'savings_finding_status',
	schemaVersion: 1,
	subject: 'Finding accepted: Rightsize the build agents',
	content: 'Rightsize the build agents was accepted.',
	htmlContent: '<p>Rightsize the build agents was accepted.</p>',
	timestamp: '2026-10-19T08:00:00Z',
	notificationChannelId: CHANNEL_ID,
	deliveryId: 'delivery-0192a3b4c5d67e8f9a0b1c2d3e4f5a6b',
	data: {
		savingsFindingId: 'sav_AAAAAAAAAAAAAAAAAAAAAA',
		workspaceId: 'wsp_AAAAAAAAAAAAAAAAAAAAAA',
		title: 'Rightsize the build agents',
		status: 'accepted',
		previousStatus: 'open',
		estimatedMonthlySaving: '120.50000000',
		currency: 'EUR',
		changedAt: '2026-10-19T07:59:58Z',
	},
};

const MESSAGE_ID = 'delivery-0192a3b4c5d67e8f9a0b1c2d3e4f5a6b';
const MESSAGE_TIMESTAMP = String(Date.parse(delivery.timestamp) / 1000);

function sign(body: Buffer | string, secret = SECRET): string {
	const mac = createHmac('sha256', Buffer.from(secret, 'utf8'));
	return `v1,${mac.update(`${MESSAGE_ID}.${MESSAGE_TIMESTAMP}.`).update(body).digest('base64')}`;
}

const trigger = new CostnativeTrigger();
const methods = trigger.webhookMethods.default;

describe('webhook', () => {
	const rawBody = Buffer.from(JSON.stringify(delivery));
	const sentAt = Date.parse(delivery.timestamp);
	const minutes = (count: number) => count * 60 * 1000;
	const realNow = clock.now;

	// Each delivery is received as if at the moment Costnative sent it, unless a case says otherwise.
	beforeEach(() => {
		clock.now = () => sentAt;
	});
	afterEach(() => {
		clock.now = realNow;
	});

	async function receive(options: {
		rawBody?: unknown;
		signature?: string;
		events?: string[];
		secret?: string | null;
	}) {
		const secret = options.secret === undefined ? SECRET : options.secret;
		const headers: Record<string, string> = {
			'webhook-id': MESSAGE_ID,
			'webhook-timestamp': MESSAGE_TIMESTAMP,
		};
		if (options.signature !== undefined) {
			headers['webhook-signature'] = options.signature;
		}
		const { context, response, logged } = webhookContext({
			rawBody: options.rawBody ?? rawBody,
			headers,
			events: options.events ?? ['savings_finding_status'],
			staticData: secret === null ? { channelId: CHANNEL_ID } : { channelId: CHANNEL_ID, signingSecret: secret },
		});
		const result = await trigger.webhook.call(context);
		return { result, response, logged };
	}

	it('starts the workflow with the body of a correctly signed delivery', async () => {
		const { result, response } = await receive({ signature: sign(rawBody) });

		expect(result.workflowData).toEqual([[{ json: delivery }]]);
		expect(response.status).toBeUndefined();
	});

	it.each([
		['its own delivery id', delivery],
		['the null delivery id of a channel test', { ...delivery, deliveryId: null }],
		['no delivery id', { ...delivery, deliveryId: undefined }],
	])('hands on a body with %s as signed', async (_, sent) => {
		const body = Buffer.from(JSON.stringify(sent));
		const { result } = await receive({ rawBody: body, signature: sign(body) });

		expect(result.workflowData).toEqual([[{ json: JSON.parse(body.toString()) }]]);
	});

	it('verifies the raw body when n8n keeps it as a string', async () => {
		const text = rawBody.toString('utf8');
		const { result } = await receive({ rawBody: text, signature: sign(text) });

		expect(result.workflowData).toEqual([[{ json: delivery }]]);
	});

	const refused: Array<[string, Parameters<typeof receive>[0]]> = [
		[
			'a tampered body',
			{
				rawBody: Buffer.from(JSON.stringify({ ...delivery, subject: 'Something else' })),
				signature: sign(rawBody),
			},
		],
		['an unsigned delivery', {}],
		['a signature made with another secret', { signature: sign(rawBody, 'another secret') }],
		[
			'a signature without the v1, prefix',
			{ signature: sign(rawBody).slice('v1,'.length) },
		],
		['a signature of the wrong length', { signature: sign(rawBody).slice(0, -4) }],
		['a signature that is not base64', { signature: `v1,${'!'.repeat(44)}` }],
		['an empty signature', { signature: '' }],
		['a delivery while no secret is stored', { signature: sign(rawBody), secret: null }],
		['a delivery while the stored secret is empty', { signature: sign(rawBody, ''), secret: '' }],
		['a request without the raw body', { rawBody: { parsed: true }, signature: sign(rawBody) }],
	];

	it.each(refused)('refuses %s with 401 and does not start the workflow', async (_, options) => {
		const { result, response } = await receive(options);

		expect(result.workflowData).toBeUndefined();
		expect(result.noWebhookResponse).toBe(true);
		expect(response).toEqual({ status: 401, body: 'Unauthorized', ended: true });
	});

	it('starts the workflow with a cost alert once it is selected', async () => {
		const alert = { ...delivery, type: 'cost_alert', data: { costAlertName: 'Weekly spend' } };
		const body = Buffer.from(JSON.stringify(alert));
		const { result, logged } = await receive({ rawBody: body, signature: sign(body), events: ['cost_alert'] });

		expect(result.workflowData).toEqual([[{ json: alert }]]);
		expect(logged).toEqual([]);
	});

	it('answers 200, does not start the workflow and logs a warning for an event that is not selected', async () => {
		const { result, response, logged } = await receive({
			signature: sign(rawBody),
			events: ['anomaly_status', 'connection_health'],
		});

		expect(logged).toEqual([expect.stringContaining('"savings_finding_status"')]);

		expect(result.workflowData).toBeUndefined();
		expect(response).toEqual({ status: 200, body: 'Ignored', ended: true });
	});

	it('answers 200 for a signed delivery that names no event type', async () => {
		const body = Buffer.from(JSON.stringify({ ...delivery, type: undefined }));
		const { result, response } = await receive({ rawBody: body, signature: sign(body) });

		expect(result.workflowData).toBeUndefined();
		expect(response.status).toBe(200);
	});

	it('answers 400 for a signed body that is not a JSON object', async () => {
		const body = Buffer.from('[1,2,3]');
		const { result, response } = await receive({ rawBody: body, signature: sign(body) });

		expect(result.workflowData).toBeUndefined();
		expect(response.status).toBe(400);
	});

	describe('timestamp window', () => {
		it.each([
			['sent just now', 0],
			['sent 5 minutes ago', minutes(5)],
			['stamped 5 minutes ahead of this clock', -minutes(5)],
		])('starts the workflow for a delivery %s', async (_, offset) => {
			clock.now = () => sentAt + offset;
			const { result } = await receive({ signature: sign(rawBody) });

			expect(result.workflowData).toEqual([[{ json: delivery }]]);
		});

		it.each([
			['sent 6 minutes ago', minutes(6)],
			['stamped 6 minutes ahead of this clock', -minutes(6)],
		])('refuses a correctly signed delivery %s with 401', async (_, offset) => {
			clock.now = () => sentAt + offset;
			const { result, response } = await receive({ signature: sign(rawBody) });

			expect(result.workflowData).toBeUndefined();
			expect(response).toEqual({ status: 401, body: 'Unauthorized', ended: true });
		});

		it.each([
			['without a timestamp', undefined],
			['with a timestamp that is not a date', 'yesterday'],
			['with a timestamp without a time zone', '2026-10-19T08:00:00'],
			['with a timestamp that is not a string', 1792396800],
		])('refuses a correctly signed delivery %s with 401', async (_, timestamp) => {
			const body = Buffer.from(JSON.stringify({ ...delivery, timestamp }));
			const { result, response } = await receive({ rawBody: body, signature: sign(body) });

			expect(result.workflowData).toBeUndefined();
			expect(response).toEqual({ status: 401, body: 'Unauthorized', ended: true });
		});
	});
});

// golden/delivery.json is one delivery exactly as Costnative's webhook sender writes it: the raw
// body it signs, the headers it sends and the secret it signs with. It is written by the sender and
// never edited by hand.
describe("the backend's golden delivery", () => {
	const rawBody = Buffer.from(golden.body, 'utf8');
	const body = JSON.parse(golden.body) as { notificationChannelId: string; timestamp: string };
	const realNow = clock.now;

	beforeEach(() => {
		clock.now = () => Date.parse(body.timestamp);
	});
	afterEach(() => {
		clock.now = realNow;
	});

	async function receive(received: Buffer, headers: Record<string, string> = golden.headers) {
		const { context, response } = webhookContext({
			rawBody: received,
			headers,
			events: ['savings_finding_status'],
			staticData: { channelId: body.notificationChannelId, signingSecret: golden.secret },
		});
		const result = await trigger.webhook.call(context);
		return { result, response };
	}

	it('starts the workflow with its body, whose deliveryId is its webhook-id', async () => {
		const { result, response } = await receive(rawBody);

		expect(JSON.parse(golden.body)).toMatchObject({
			deliveryId: golden.headers['webhook-id'],
			occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{7}Z$/),
		});
		expect(result.workflowData).toEqual([[{ json: JSON.parse(golden.body) }]]);
		expect(response.status).toBeUndefined();
	});

	// Without these, the golden delivery tests nothing the hand-written one above does not: a node
	// that verifies a re-serialised body, or reads only whole-second timestamps, would pass both.
	it('carries a body and a timestamp that re-serialising would change', () => {
		expect(golden.body).not.toBe(JSON.stringify(JSON.parse(golden.body)));
		expect(body.timestamp).not.toBe(new Date(body.timestamp).toISOString());
	});

	it('is refused with 401 when one byte of its body changes and its signature is kept', async () => {
		const tampered = Buffer.from(rawBody);
		// The last digit of the saving in data: 412.50 becomes 412.51.
		const index = tampered.lastIndexOf('412.50');
		expect(index).toBeGreaterThan(-1);
		tampered[index + 5] = '1'.charCodeAt(0);

		const { result, response } = await receive(tampered);

		expect(result.workflowData).toBeUndefined();
		expect(response).toEqual({ status: 401, body: 'Unauthorized', ended: true });
	});

	it('is refused with 401 when its webhook-signature is wrong', async () => {
		const { result, response } = await receive(rawBody, {
			...golden.headers,
			'webhook-signature': `v1,${Buffer.alloc(32).toString('base64')}`,
		});

		expect(result.workflowData).toBeUndefined();
		expect(response).toEqual({ status: 401, body: 'Unauthorized', ended: true });
	});

	it('is refused with 401 when its webhook-timestamp is six minutes from this clock', async () => {
		clock.now = () => Date.parse(body.timestamp) + 6 * 60 * 1000;
		const { result, response } = await receive(rawBody);

		expect(result.workflowData).toBeUndefined();
		expect(response).toEqual({ status: 401, body: 'Unauthorized', ended: true });
	});

	it('is refused with 401 when a proxy dropped its webhook-* headers', async () => {
		const { result, response } = await receive(rawBody, {
			'Content-Type': golden.headers['Content-Type'],
		});

		expect(result.workflowData).toBeUndefined();
		expect(response).toEqual({ status: 401, body: 'Unauthorized', ended: true });
	});
});

// The channel as GET and PATCH /v1/notification-channels/{notificationChannelId} answer it: the address
// by its host alone, and whether it has a secret, never which.
const storedChannel = (eventTypes?: string[], isEnabled = true) =>
	fullResponse(200, {
		id: CHANNEL_ID,
		type: 'webhook',
		name: 'n8n: Savings to Slack',
		webhook: {
			urlHost: 'n8n.example.com',
			hasSigningSecret: true,
			...(eventTypes === undefined ? {} : { eventTypes }),
		},
		isEnabled,
		createdAt: '2026-10-19T08:00:00Z',
	});
const CHANNEL_PATH = `/v1/notification-channels/${CHANNEL_ID}`;
const stored = () => ({ channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL });
const sent = (requests: RecordedRequest[]) => requests.map((r) => [r.options.method, r.options.url]);

// Runs a hook to its end, letting every wait between two sends pass at once.
async function settle<T>(promise: Promise<T>): Promise<PromiseSettledResult<T>> {
	const settled = Promise.allSettled([promise]);
	await vi.runAllTimersAsync();
	return (await settled)[0];
}

describe('activation', () => {
	it('creates a webhook channel subscribed to the chosen events and stores its id and secret', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['savings_finding_status', 'anomaly_status'] },
			responses: [
				{
					id: CHANNEL_ID,
					type: 'webhook',
					name: 'n8n: Savings to Slack',
					webhook: {
						urlHost: 'n8n.example.com',
						hasSigningSecret: true,
						eventTypes: ['savings_finding_status', 'anomaly_status'],
						signingSecret: SECRET,
					},
					isEnabled: true,
					createdAt: '2026-10-19T08:00:00Z',
				},
			],
		});

		await expect(methods.create.call(context)).resolves.toBe(true);

		expect(requests).toHaveLength(1);
		expect(requests[0].credential).toBe('costnativeApi');
		expect(requests[0].options).toMatchObject({
			method: 'POST',
			baseURL: 'https://api.costnative.test',
			url: '/v1/notification-channels',
			body: {
				name: 'n8n: Savings to Slack',
				webhook: {
					url: 'https://n8n.example.com/webhook/abc/webhook',
					eventTypes: ['savings_finding_status', 'anomaly_status'],
				},
			},
		});
		// No secret is sent: Costnative generates it and returns it once.
		expect(requests[0].options.body).not.toHaveProperty('webhook.signingSecret');
		expect(staticData).toEqual({ channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL });
	});

	it('deletes the channel it created and fails when no signing secret comes back', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [{ id: CHANNEL_ID, webhook: { signingSecret: null } }, fullResponse(204)],
		});

		await expect(methods.create.call(context)).rejects.toThrow(/signing secret/);

		expect(requests.map((r) => [r.options.method, r.options.url])).toEqual([
			['POST', '/v1/notification-channels'],
			['DELETE', `/v1/notification-channels/${CHANNEL_ID}`],
		]);
		expect(staticData).toEqual({});
	});

	it('subscribes to connection_imported, the first import notice', async () => {
		const events = trigger.description.properties.find((property) => property.name === 'events');
		expect(events?.options).toContainEqual(
			expect.objectContaining({ value: 'connection_imported' }),
		);

		const { context, requests, staticData } = hookContext({
			parameters: { events: ['connection_imported'] },
			responses: [{ id: CHANNEL_ID, webhook: { signingSecret: SECRET } }],
		});

		await expect(methods.create.call(context)).resolves.toBe(true);

		expect(requests).toHaveLength(1);
		expect(requests[0].options).toMatchObject({
			method: 'POST',
			url: '/v1/notification-channels',
			body: { webhook: { eventTypes: ['connection_imported'] } },
		});
		expect(staticData).toEqual({ channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL });
	});

	it('refuses to activate without an event', async () => {
		const { context, requests } = hookContext({ parameters: { events: [] }, responses: [] });

		await expect(methods.create.call(context)).rejects.toThrow(/at least one event/);
		expect(requests).toHaveLength(0);
	});

	it('refuses to activate when n8n has no webhook URL for the trigger', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [{ id: CHANNEL_ID, webhook: { signingSecret: SECRET } }],
			webhookUrl: '',
		});

		await expect(methods.create.call(context)).rejects.toThrow(/no webhook URL/);
		expect(requests).toHaveLength(0);
		expect(staticData).toEqual({});
	});

	it('cuts the channel name to the 200 characters the API accepts', async () => {
		const workflowName = `${'a'.repeat(250)}${'z'.repeat(50)}`;
		const { context, requests } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [{ id: CHANNEL_ID, webhook: { signingSecret: SECRET } }],
			workflow: { id: 'wf1', name: workflowName, active: false },
		});

		await expect(methods.create.call(context)).resolves.toBe(true);

		const { name } = requests[0].options.body as { name: string };
		expect(name).toHaveLength(200);
		expect(name).toBe(`n8n: ${'a'.repeat(195)}`);
	});

	it.each([
		['the workflow id when the workflow has no name', { id: 'wf1', active: false }, 'n8n: wf1'],
		['"workflow" when the workflow has neither name nor id', { active: false }, 'n8n: workflow'],
	])('names the channel after %s', async (_, workflow, expected) => {
		const { context, requests } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [{ id: CHANNEL_ID, webhook: { signingSecret: SECRET } }],
			workflow,
		});

		await expect(methods.create.call(context)).resolves.toBe(true);

		expect(requests[0].options.body).toMatchObject({ name: expected });
	});

	// Without a stored id, deactivation could never delete the channel, which would keep posting to
	// a URL nothing listens on.
	it.each([
		['no id', { webhook: { signingSecret: SECRET } }],
		['an empty id', { id: '', webhook: { signingSecret: SECRET } }],
	])('fails and stores nothing when the new channel comes back with %s', async (_, answer) => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [answer],
		});

		await expect(methods.create.call(context)).rejects.toThrow(
			/did not return the new webhook channel/,
		);
		expect(requests.map((r) => [r.options.method, r.options.url])).toEqual([['POST', '/v1/notification-channels']]);
		expect(staticData).toEqual({});
	});

	it('reports a channel it has never created as missing without calling the API', async () => {
		const { context, requests } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [],
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(false);
		expect(requests).toHaveLength(0);
	});

	it('keeps a stored channel subscribed to the selected events, in any order', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan', 'anomaly_status'] },
			responses: [storedChannel(['anomaly_status', 'tracked_spend_above_plan'])],
			staticData: { channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL },
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(true);
		expect(requests).toHaveLength(1);
		expect(requests[0].options).toMatchObject({ method: 'GET', url: `/v1/notification-channels/${CHANNEL_ID}` });
		expect(staticData).toEqual({ channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL });
	});

	it('bounds the create, check and update requests at 60 seconds', async () => {
		const { context, requests } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [
				{ id: CHANNEL_ID, webhook: { signingSecret: SECRET } },
				storedChannel(['tracked_spend_above_plan']),
				storedChannel([]),
			],
		});

		await expect(methods.create.call(context)).resolves.toBe(true);
		await expect(methods.checkExists.call(context)).resolves.toBe(true);
		await expect(methods.delete.call(context)).resolves.toBe(true);

		expect(requests.map((r) => [r.options.method, r.options.timeout])).toEqual([
			['POST', 60_000],
			['GET', 60_000],
			['PATCH', 60_000],
		]);
	});

	// A budget or an alert names the channel by its id, so a new channel under the same name tells
	// nobody of the budget.
	it('keeps the channel when a workflow is published again', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel([]), storedChannel([]), storedChannel(['tracked_spend_above_plan'])],
			staticData: stored(),
		});

		// n8n removes the former version's webhook, then checks and creates the new version's.
		await expect(methods.delete.call(context)).resolves.toBe(true);
		await expect(methods.checkExists.call(context)).resolves.toBe(true);

		expect(sent(requests)).toEqual([
			['PATCH', CHANNEL_PATH],
			['GET', CHANNEL_PATH],
			['PATCH', CHANNEL_PATH],
		]);
		expect(requests[2].options.body).toEqual({
			webhook: { url: WEBHOOK_URL, eventTypes: ['tracked_spend_above_plan'] },
		});
		expect(staticData).toEqual(stored());
	});

	it('reuses the remembered channel when n8n goes from delete to create', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel([]), storedChannel([]), storedChannel(['tracked_spend_above_plan'])],
			staticData: stored(),
		});

		await expect(methods.delete.call(context)).resolves.toBe(true);
		await expect(methods.create.call(context)).resolves.toBe(true);

		expect(sent(requests)).toEqual([
			['PATCH', CHANNEL_PATH],
			['GET', CHANNEL_PATH],
			['PATCH', CHANNEL_PATH],
		]);
		expect(staticData).toEqual(stored());
	});

	// n8n keeps a node's own static data under the node's name, which a rename changes.
	it('keeps the channel when the trigger was renamed between two versions', async () => {
		const staticData: IDataObject = stored();
		const { context, requests } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel(['tracked_spend_above_plan'])],
			staticData,
			nodeName: 'When a budget is hit',
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(true);

		expect(sent(requests)).toEqual([['GET', CHANNEL_PATH]]);
		expect(staticData).toEqual(stored());
	});

	it.each([
		['subscribes to no events', undefined],
		['subscribes to other events', ['connection_health', 'anomaly_status']],
		['subscribes to more events', ['tracked_spend_above_plan', 'anomaly_status']],
		['subscribes to fewer events', []],
	])('updates a stored channel whose read-back %s', async (_, events) => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel(events), storedChannel(['tracked_spend_above_plan'])],
			staticData: stored(),
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(true);

		expect(sent(requests)).toEqual([
			['GET', CHANNEL_PATH],
			['PATCH', CHANNEL_PATH],
		]);
		// Neither the name, which someone may have changed in Costnative, nor the secret is sent.
		expect(requests[1].options.body).toEqual({
			webhook: { url: WEBHOOK_URL, eventTypes: ['tracked_spend_above_plan'] },
		});
		expect(staticData).toEqual(stored());
	});

	// n8n runs checkExists at every start with the static data it saved before, so a changed
	// WEBHOOK_URL meets the channel made for the former address.
	it('moves a stored channel to the new webhook address', async () => {
		const moved = 'https://n8n.example.org/webhook/abc/webhook';
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel(['tracked_spend_above_plan']), storedChannel(['tracked_spend_above_plan'])],
			staticData: stored(),
			webhookUrl: moved,
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(true);

		expect(sent(requests)).toEqual([
			['GET', CHANNEL_PATH],
			['PATCH', CHANNEL_PATH],
		]);
		expect(requests[1].options.body).toEqual({ webhook: { url: moved, eventTypes: ['tracked_spend_above_plan'] } });
		expect(staticData).toEqual({ ...stored(), webhookUrl: moved });
	});

	it('makes a new channel when the stored one is deleted between the check and the update', async () => {
		const newChannel = 'app_BBBBBBBBBBBBBBBBBBBBBB';
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [
				storedChannel([]),
				fullResponse(404, { title: 'Not found' }),
				{ id: newChannel, webhook: { signingSecret: 'whsec_new' } },
			],
			staticData: stored(),
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(false);
		expect(staticData).toEqual({});
		await expect(methods.create.call(context)).resolves.toBe(true);

		expect(sent(requests)).toEqual([
			['GET', CHANNEL_PATH],
			['PATCH', CHANNEL_PATH],
			['POST', '/v1/notification-channels'],
		]);
		expect(staticData).toEqual({
			channelId: newChannel,
			signingSecret: 'whsec_new',
			webhookUrl: WEBHOOK_URL,
		});
	});

	it.each([
		['no event', { events: [] }, WEBHOOK_URL, /at least one event/],
		['no webhook URL', { events: ['tracked_spend_above_plan'] }, '', /no webhook URL/],
	])('refuses to switch a stored channel on with %s', async (_, parameters, webhookUrl, reason) => {
		const { context, requests, staticData } = hookContext({
			parameters,
			responses: [],
			staticData: stored(),
			webhookUrl,
		});

		await expect(methods.checkExists.call(context)).rejects.toThrow(reason);
		expect(requests).toHaveLength(0);
		expect(staticData).toEqual(stored());
	});

	describe('an update the API refuses', () => {
		const refusal = (status: number) =>
			fullResponse(status, { title: 'Refused', status, code: 'refused', detail: 'Not now.' });

		beforeEach(() => {
			vi.useFakeTimers();
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		// A 409 says that another request changed the channel at the same time and nothing was written.
		it('sends an update again after a 409', async () => {
			const { context, requests, staticData } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [storedChannel([]), refusal(409), storedChannel(['tracked_spend_above_plan'])],
				staticData: stored(),
			});

			expect(await settle(methods.checkExists.call(context))).toEqual({
				status: 'fulfilled',
				value: true,
			});
			expect(sent(requests)).toEqual([
				['GET', CHANNEL_PATH],
				['PATCH', CHANNEL_PATH],
				['PATCH', CHANNEL_PATH],
			]);
			expect(requests[2].options.body).toEqual(requests[1].options.body);
			expect(staticData).toEqual(stored());
		});

		it('sends an update again when its answer was lost', async () => {
			const { context, requests } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [
					storedChannel([]),
					Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
					storedChannel(['tracked_spend_above_plan']),
				],
				staticData: stored(),
			});

			expect(await settle(methods.checkExists.call(context))).toMatchObject({ value: true });
			expect(requests).toHaveLength(3);
		});

		it.each([
			[409, 5],
			[412, 2],
			[403, 2],
		])('fails on a %s and keeps the channel it knows', async (status, count) => {
			const { context, requests, staticData } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [storedChannel([]), ...Array.from({ length: 4 }, () => refusal(status))],
				staticData: { ...stored(), webhookUrl: 'https://former.example.com/webhook' },
			});

			const result = await settle(methods.checkExists.call(context));

			expect(result).toMatchObject({ status: 'rejected', reason: { description: 'Not now.' } });
			expect(requests).toHaveLength(count);
			// The former address stays too, so the next activation sends the new one again.
			expect(staticData).toEqual({
				...stored(),
				webhookUrl: 'https://former.example.com/webhook',
			});
		});
	});

	it('replaces a stored channel that was disabled in Costnative', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel(['tracked_spend_above_plan'], false), fullResponse(204)],
			staticData: { channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL },
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(false);
		expect(requests.map((r) => r.options.method)).toEqual(['GET', 'DELETE']);
		expect(staticData).toEqual({});
	});

	it('forgets a stored channel that was deleted in Costnative', async () => {
		const { context, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [fullResponse(404, { title: 'Not found' })],
			staticData: { channelId: CHANNEL_ID, signingSecret: SECRET },
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(false);
		expect(staticData).toEqual({});
	});

	it('replaces a stored channel whose secret was lost', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel(['tracked_spend_above_plan']), fullResponse(204)],
			staticData: { channelId: CHANNEL_ID },
		});

		await expect(methods.checkExists.call(context)).resolves.toBe(false);
		expect(requests.map((r) => r.options.method)).toEqual(['GET', 'DELETE']);
		expect(staticData).toEqual({});
	});

	describe('a create whose answer is lost', () => {
		const idempotencyKey = (request: { options: { headers?: unknown } }) =>
			(request.options.headers as Record<string, unknown> | undefined)?.['Idempotency-Key'];
		const created = { id: CHANNEL_ID, type: 'webhook', webhook: { eventTypes: ['tracked_spend_above_plan'] } };
		// What n8n raises when no answer came back, and when a proxy answered for the API.
		const lost: Array<[string, () => Error]> = [
			[
				'a reset connection',
				() => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
			],
			[
				'a timeout',
				() => Object.assign(new Error('timeout of 60000ms exceeded'), { code: 'ECONNABORTED' }),
			],
			...[502, 503, 504].map((status): [string, () => Error] => [
				`a ${status}`,
				() =>
					Object.assign(new Error(`Request failed with status code ${status}`), {
						httpCode: String(status),
					}),
			]),
		];

		beforeEach(() => {
			vi.useFakeTimers();
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		it('sends an Idempotency-Key with the channel create', async () => {
			const { context, requests } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [{ ...created, webhook: { ...created.webhook, signingSecret: SECRET } }],
			});

			await expect(methods.create.call(context)).resolves.toBe(true);

			expect(requests).toHaveLength(1);
			expect(idempotencyKey(requests[0])).toMatch(
				/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
			);
		});

		it.each(lost)(
			'resends a create whose answer was lost to %s under the same key and deletes the replayed channel',
			async (_, failure) => {
				// The replay of a create the API already made names the channel without its secret.
				const { context, requests, staticData } = hookContext({
					parameters: { events: ['tracked_spend_above_plan'] },
					responses: [failure(), created, fullResponse(204)],
				});

				const result = await settle(methods.create.call(context));

				expect(result.status).toBe('rejected');
				expect((result as PromiseRejectedResult).reason.message).toMatch(/signing secret/);
				expect(requests.map((r) => [r.options.method, r.options.url])).toEqual([
					['POST', '/v1/notification-channels'],
					['POST', '/v1/notification-channels'],
					['DELETE', `/v1/notification-channels/${CHANNEL_ID}`],
				]);
				expect(idempotencyKey(requests[1])).toBe(idempotencyKey(requests[0]));
				expect(requests[1].options.body).toEqual(requests[0].options.body);
				expect(staticData).toEqual({});
			},
		);

		it('stores the channel a resend creates when the first attempt never reached the API', async () => {
			const { context, requests, staticData } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [lost[0][1](), { ...created, webhook: { ...created.webhook, signingSecret: SECRET } }],
			});

			const result = await settle(methods.create.call(context));

			expect(result).toEqual({ status: 'fulfilled', value: true });
			expect(requests).toHaveLength(2);
			expect(staticData).toEqual({ channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL });
		});

		it('gives up after three resends and stores nothing', async () => {
			const { context, requests, staticData } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: lost.slice(0, 4).map(([, failure]) => failure()),
			});

			const result = await settle(methods.create.call(context));

			expect(result.status).toBe('rejected');
			expect(requests).toHaveLength(4);
			expect(new Set(requests.map(idempotencyKey)).size).toBe(1);
			expect(staticData).toEqual({});
		});

		// Starts the hook and reports, at each step of the fake clock, whether it has finished.
		function start<T>(promise: Promise<T>) {
			const state: { result?: PromiseSettledResult<T> } = {};
			void Promise.allSettled([promise]).then(([result]) => {
				state.result = result;
			});
			return state;
		}

		it('waits 1, 2 and 4 seconds before its three resends', async () => {
			const { context, requests } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: lost.slice(0, 4).map(([, failure]) => failure()),
			});

			const hook = start(methods.create.call(context));

			await vi.advanceTimersByTimeAsync(999);
			expect(requests).toHaveLength(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(requests).toHaveLength(2);

			await vi.advanceTimersByTimeAsync(1_999);
			expect(requests).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(1);
			expect(requests).toHaveLength(3);

			await vi.advanceTimersByTimeAsync(3_999);
			expect(requests).toHaveLength(3);
			expect(hook.result).toBeUndefined();
			await vi.advanceTimersByTimeAsync(1);
			expect(requests).toHaveLength(4);

			// The last lost answer is final: the hook gives up at once, with no fourth wait.
			expect(hook.result?.status).toBe('rejected');
			expect(vi.getTimerCount()).toBe(0);
		});

		it('stores the channel a resend creates only once its wait has passed', async () => {
			const { context, requests, staticData } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [lost[0][1](), { ...created, webhook: { ...created.webhook, signingSecret: SECRET } }],
			});

			const hook = start(methods.create.call(context));

			await vi.advanceTimersByTimeAsync(999);
			expect(requests).toHaveLength(1);
			expect(hook.result).toBeUndefined();
			expect(staticData).toEqual({});

			await vi.advanceTimersByTimeAsync(1);
			expect(requests).toHaveLength(2);
			expect(hook.result).toEqual({ status: 'fulfilled', value: true });
			expect(staticData).toEqual({ channelId: CHANNEL_ID, signingSecret: SECRET, webhookUrl: WEBHOOK_URL });
		});

		it('rejects a create the API refused without waiting', async () => {
			const { context, requests } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [
					Object.assign(new Error('Request failed with status code 409'), { httpCode: '409' }),
					{ ...created, webhook: { ...created.webhook, signingSecret: SECRET } },
				],
			});

			const hook = start(methods.create.call(context));

			await vi.advanceTimersByTimeAsync(0);
			expect(requests).toHaveLength(1);
			expect(hook.result?.status).toBe('rejected');
			expect(vi.getTimerCount()).toBe(0);
		});

		it.each([400, 409, 500])('does not resend a create the API refused with %s', async (status) => {
			const { context, requests, staticData } = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [
					Object.assign(new Error(`Request failed with status code ${status}`), {
						httpCode: String(status),
					}),
					{ ...created, webhook: { ...created.webhook, signingSecret: SECRET } },
				],
			});

			const result = await settle(methods.create.call(context));

			expect(result.status).toBe('rejected');
			expect(requests).toHaveLength(1);
			expect(staticData).toEqual({});
		});

		it('uses a fresh key for each activation', async () => {
			const first = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [{ ...created, webhook: { ...created.webhook, signingSecret: SECRET } }],
			});
			const second = hookContext({
				parameters: { events: ['tracked_spend_above_plan'] },
				responses: [{ ...created, webhook: { ...created.webhook, signingSecret: SECRET } }],
			});

			await methods.create.call(first.context);
			await methods.create.call(second.context);

			expect(idempotencyKey(first.requests[0])).toEqual(expect.any(String));
			expect(idempotencyKey(second.requests[0])).not.toBe(idempotencyKey(first.requests[0]));
		});
	});
});

describe('deactivation', () => {
	it('keeps the channel and what it knows of it, and unsubscribes it from every event', async () => {
		const { context, requests, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [storedChannel([])],
			staticData: stored(),
		});

		await expect(methods.delete.call(context)).resolves.toBe(true);

		expect(requests).toHaveLength(1);
		expect(requests[0].credential).toBe('costnativeApi');
		expect(requests[0].options).toMatchObject({
			method: 'PATCH',
			baseURL: 'https://api.costnative.test',
			url: CHANNEL_PATH,
		});
		expect(requests[0].options.body).toEqual({ webhook: { eventTypes: [] } });
		expect(staticData).toEqual(stored());
	});

	it('forgets a channel that is already gone', async () => {
		const { context, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [fullResponse(404, { title: 'Not found' })],
			staticData: stored(),
		});

		await expect(methods.delete.call(context)).resolves.toBe(true);
		expect(staticData).toEqual({});
	});

	it('fails and keeps the channel id when the API refuses the update', async () => {
		const { context, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [fullResponse(403, { title: 'Forbidden' })],
			staticData: stored(),
		});

		await expect(methods.delete.call(context)).rejects.toThrow();
		expect(staticData).toEqual(stored());
	});

	it('has nothing to update when no channel was created', async () => {
		const { context, requests } = hookContext({ parameters: { events: [] }, responses: [] });

		await expect(methods.delete.call(context)).resolves.toBe(true);
		expect(requests).toHaveLength(0);
	});
});

// n8n ends a test listen with the same delete as a deactivation, so only what create stored tells
// the two apart.
describe('a test listen in the editor', () => {
	const testUrl = 'https://n8n.example.com/webhook-test/abc/webhook';

	it('deletes the channel it made and forgets it', async () => {
		const staticData: IDataObject = {};
		const listen = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [{ id: CHANNEL_ID, webhook: { signingSecret: SECRET } }],
			staticData,
			webhookUrl: testUrl,
			activation: 'manual',
		});
		await expect(methods.checkExists.call(listen.context)).resolves.toBe(false);
		await expect(methods.create.call(listen.context)).resolves.toBe(true);
		expect(listen.requests[0].options.body).toMatchObject({ webhook: { url: testUrl } });

		const end = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [fullResponse(204)],
			staticData,
			webhookUrl: testUrl,
			activation: 'update',
		});
		await expect(methods.delete.call(end.context)).resolves.toBe(true);

		expect(sent(end.requests)).toEqual([['DELETE', CHANNEL_PATH]]);
		expect(staticData).toEqual({});
	});

	it('fails and keeps the channel id when the API refuses the delete', async () => {
		const { context, staticData } = hookContext({
			parameters: { events: ['tracked_spend_above_plan'] },
			responses: [fullResponse(403, { title: 'Forbidden' })],
			staticData: { ...stored(), isTestListen: true },
		});

		await expect(methods.delete.call(context)).rejects.toThrow();
		expect(staticData).toEqual({ ...stored(), isTestListen: true });
	});
});
