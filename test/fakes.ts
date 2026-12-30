import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INode,
	INodeProperties,
	IWebhookFunctions,
	WorkflowActivateMode,
} from 'n8n-workflow';

import { Costnative } from '../nodes/Costnative/Costnative.node';

// Hand-made stand-ins for the `this` n8n passes to a node's methods: only what the nodes call, with
// every outgoing request recorded and answered from a queue.

export const CREDENTIALS = { apiToken: 'cf_org_test', baseUrl: 'https://api.costnative.test/' };

export interface RecordedRequest {
	credential: string;
	options: IHttpRequestOptions;
}

const node: INode = {
	id: 'node-id',
	name: 'Costnative',
	type: '@costnative/n8n-nodes-costnative.costnative',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

/** A resource locator's value as n8n saves it. */
export const locator = (mode: 'list' | 'url' | 'id', value: string) => ({ __rl: true, mode, value });

const isLocator = (value: unknown): value is ReturnType<typeof locator> =>
	typeof value === 'object' && value !== null && '__rl' in value;

/** The mode of the locator the node declares under this name. The five differ only by name. */
export function locatorMode(name: string, mode: string) {
	const declared = new Costnative().description.properties.find(
		(property: INodeProperties) => property.name === name && property.type === 'resourceLocator',
	);
	const found = declared?.modes?.find((candidate) => candidate.name === mode);
	if (found === undefined) {
		throw new Error(`The node declares no ${mode} mode for ${name}`);
	}
	return found;
}

// What n8n makes of a parameter: the locator itself unless the node asks for its value, and then the
// one group of the mode's extractValue expression, or an error where the text does not match it.
function read(name: string, value: unknown, options: unknown): unknown {
	const extracts = (options as { extractValue?: boolean } | undefined)?.extractValue === true;
	if (!extracts || !isLocator(value)) {
		return value;
	}
	const { extractValue } = locatorMode(name, value.mode);
	if (extractValue === undefined) {
		return value.value;
	}
	const found = new RegExp(extractValue.regex).exec(value.value);
	if (found?.length !== 2) {
		throw new Error(`${name} parameter's value is invalid`);
	}
	return found[1];
}

function parameterReader(parameters: Record<string, unknown>) {
	return (name: string, ...rest: unknown[]) => {
		if (name in parameters) {
			return read(name, parameters[name], rest[rest.length - 1]);
		}
		// getNodeParameter(name, itemIndex, fallback) on execute, (name, fallback) everywhere else.
		const fallback = typeof rest[0] === 'number' ? rest[1] : rest[0];
		if (fallback !== undefined) {
			return fallback;
		}
		// n8n fills in the declared default of a field nobody touched.
		const declared = new Costnative().description.properties.find((property) => property.name === name);
		if (declared !== undefined) {
			return declared.default;
		}
		throw new Error(`Could not get parameter "${name}"`);
	};
}

function requester(responses: unknown[], requests: RecordedRequest[]) {
	return async (credential: string, options: IHttpRequestOptions) => {
		requests.push({ credential, options: structuredClone(options) });
		if (responses.length === 0) {
			throw new Error(`No response queued for ${options.method} ${options.url}`);
		}
		const response = responses.shift();
		if (response instanceof Error) {
			throw response;
		}
		return response;
	};
}

/** One parameter map runs the node on one input item; a list runs it on one item per map. */
export function executeContext(
	parameters: Record<string, unknown> | Array<Record<string, unknown>>,
	responses: unknown[],
	credentials: IDataObject = CREDENTIALS,
) {
	const requests: RecordedRequest[] = [];
	const readers = (Array.isArray(parameters) ? parameters : [parameters]).map(parameterReader);
	const context = {
		getInputData: () => readers.map(() => ({ json: {} })),
		getNodeParameter: (name: string, itemIndex: number, ...rest: unknown[]) => {
			const read = readers[itemIndex];
			if (read === undefined) {
				throw new Error(`No input item ${itemIndex} for parameter "${name}"`);
			}
			return read(name, itemIndex, ...rest);
		},
		getNode: () => node,
		getCredentials: async () => credentials,
		continueOnFail: () => false,
		helpers: { httpRequestWithAuthentication: requester(responses, requests) },
	};
	return { context: context as unknown as IExecuteFunctions, requests };
}

/** The `this` of a picker's search, which reads the node's other fields and calls the API. */
export function searchContext(parameters: Record<string, unknown>, responses: unknown[]) {
	const requests: RecordedRequest[] = [];
	const context = {
		getNodeParameter: parameterReader(parameters),
		getNode: () => node,
		getCredentials: async () => CREDENTIALS,
		helpers: { httpRequestWithAuthentication: requester(responses, requests) },
	};
	return { context: context as unknown as ILoadOptionsFunctions, requests };
}

/**
 * The workflow's static data, with what the trigger stored as `triggerData`. n8n keeps a node's own
 * data under the node's name, and the global data under one key. In the global data it notices a value
 * that is set or deleted, and not a change inside one that was set, so this keeps only the former two.
 */
function staticDataOf(triggerData: IDataObject) {
	const byNode: Record<string, IDataObject> = { [node.name]: triggerData };
	const key = `costnativeTrigger:${node.id}`;
	const replace = (value: IDataObject) => {
		for (const name of Object.keys(triggerData)) {
			delete triggerData[name];
		}
		Object.assign(triggerData, value);
		return true;
	};
	const global = new Proxy<IDataObject>(
		{ [key]: true },
		{
			get: (_, name) =>
				name === key && Object.keys(triggerData).length > 0
					? Object.freeze({ ...triggerData })
					: undefined,
			set: (_, name, value: IDataObject) => name === key && replace(value),
			deleteProperty: (_, name) => name === key && replace({}),
		},
	);
	return (type: string, name: string) => (type === 'global' ? global : (byNode[name] ??= {}));
}

export function hookContext(options: {
	parameters: Record<string, unknown>;
	responses: unknown[];
	/** What the trigger has stored. */
	staticData?: IDataObject;
	webhookUrl?: string;
	workflow?: { id?: string; name?: string; active: boolean };
	/** 'manual' for a test listen in the editor, as n8n has it. */
	activation?: WorkflowActivateMode;
	nodeName?: string;
}) {
	const requests: RecordedRequest[] = [];
	const staticData = options.staticData ?? {};
	const workflow = options.workflow ?? { id: 'wf1', name: 'Savings to Slack', active: false };
	const name = options.nodeName ?? node.name;
	const dataOf = staticDataOf(staticData);
	const context = {
		getNodeParameter: parameterReader(options.parameters),
		getActivationMode: () => options.activation ?? 'activate',
		getNode: () => ({ ...node, name }),
		getCredentials: async () => CREDENTIALS,
		getWorkflowStaticData: (type: string) => dataOf(type, name),
		getNodeWebhookUrl: () => options.webhookUrl ?? 'https://n8n.example.com/webhook/abc/webhook',
		getWorkflow: () => workflow,
		helpers: { httpRequestWithAuthentication: requester(options.responses, requests) },
	};
	return { context: context as unknown as IHookFunctions, requests, staticData };
}

export interface RecordedResponse {
	status?: number;
	body?: unknown;
	ended: boolean;
}

export function webhookContext(options: {
	rawBody: unknown;
	headers?: Record<string, string>;
	events: string[];
	staticData?: IDataObject;
}) {
	const response: RecordedResponse = { ended: false };
	const logged: string[] = [];
	const res = {
		status(code: number) {
			response.status = code;
			return res;
		},
		send(body: unknown) {
			response.body = body;
			return res;
		},
		end() {
			response.ended = true;
			return res;
		},
	};
	const headers = Object.fromEntries(
		Object.entries(options.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]),
	);
	const req = {
		rawBody: options.rawBody,
		header: (name: string) => headers[name.toLowerCase()],
	};
	const dataOf = staticDataOf(options.staticData ?? {});
	const context = {
		getRequestObject: () => req,
		getResponseObject: () => res,
		getWorkflowStaticData: (type: string) => dataOf(type, node.name),
		getNodeParameter: parameterReader({ events: options.events }),
		getNode: () => node,
		logger: { warn: (message: string) => logged.push(message) },
		helpers: {
			returnJsonArray: (data: IDataObject) => [{ json: data }],
		},
	};
	return { context: context as unknown as IWebhookFunctions, response, logged };
}

/** A full response, as httpRequestWithAuthentication answers with returnFullResponse. */
export function fullResponse(statusCode: number, body: unknown = '') {
	return { statusCode, body, headers: {} };
}
