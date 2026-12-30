import {
	NodeApiError,
	NodeHelpers,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeParameters,
	type INodePropertyRegexValidation,
	type JsonObject,
} from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { Costnative } from '../nodes/Costnative/Costnative.node';
import { costnativeApiRequestUnlessNotFound } from '../nodes/shared/transport';
import { version } from '../package.json';
import { executeContext, fullResponse, locator, locatorMode, searchContext } from './fakes';

const WORKSPACE = 'wsp_AAAAAAAAAAAAAAAAAAAAAA';
const REPORT = 'crp_AAAAAAAAAAAAAAAAAAAAAA';
const BUDGET = 'bud_AAAAAAAAAAAAAAAAAAAAAA';
const ALERT = 'alrt_AAAAAAAAAAAAAAAAAAAAAA';
const CONNECTION = 'prv_AAAAAAAAAAAAAAAAAAAAAA';

const node = new Costnative();

// What NodeApiError in the installed n8n-workflow makes of an error carrying httpCode 403. A literal,
// so an n8n upgrade that rewords it fails here and is reviewed rather than followed silently.
const FORBIDDEN = 'Forbidden - perhaps check your credentials?';

const forbidden = () =>
	Object.assign(new Error('Request failed with status code 403'), { httpCode: '403' });

/** Runs the node and answers what it threw, or what it returned when it did not throw. */
const failure = (context: IExecuteFunctions) =>
	node.execute.call(context).catch((error: unknown) => error);

interface Operation {
	parameters: Record<string, unknown>;
	path: string;
	qs: IDataObject;
	/** The page size of a paginated listing; undefined for a single object. */
	pageSize?: number;
}

const operations: Record<string, Operation> = {
	'anomaly getAll': {
		parameters: {
			resource: 'anomaly',
			operation: 'getAll',
			filters: {
				severities: ['high', 'critical'],
				statuses: ['open', 'acknowledged'],
				startDate: '2026-10-01T00:00:00.000+02:00',
				connectionIds: `${CONNECTION}, prv_BBBBBBBBBBBBBBBBBBBBBB`,
				workspaceId: WORKSPACE,
			},
		},
		path: '/v1/anomalies',
		qs: {
			severities: ['high', 'critical'],
			statuses: ['open', 'acknowledged'],
			startDate: '2026-10-01',
			connectionIds: [CONNECTION, 'prv_BBBBBBBBBBBBBBBBBBBBBB'],
			workspaceId: WORKSPACE,
		},
		pageSize: 100,
	},
	'budget get': {
		parameters: { resource: 'budget', operation: 'get', budgetId: locator('id', BUDGET) },
		path: `/v1/budgets/${BUDGET}`,
		qs: {},
	},
	'budget getAll': {
		parameters: { resource: 'budget', operation: 'getAll', filters: { workspaceId: WORKSPACE } },
		path: '/v1/budgets',
		qs: { workspaceId: WORKSPACE },
		pageSize: 100,
	},
	'cost query': {
		parameters: {
			resource: 'cost',
			operation: 'query',
			dateRange: 'custom',
			startDate: '2026-09-01T00:00:00',
			endDate: '2026-09-30',
			options: {
				workspaceId: WORKSPACE,
				granularity: 'month',
				groupBy: 'serviceName, tag:team',
				connectionIds: `${CONNECTION},prv_BBBBBBBBBBBBBBBBBBBBBB`,
				includeCredits: true,
				filter: '',
				measure: 'count',
				countOf: ' subAccount ',
			},
		},
		path: '/v1/costs',
		qs: {
			startDate: '2026-09-01',
			endDate: '2026-09-30',
			workspaceId: WORKSPACE,
			granularity: 'month',
			groupBy: ['serviceName', 'tag:team'],
			connectionIds: [CONNECTION, 'prv_BBBBBBBBBBBBBBBBBBBBBB'],
			includeCredits: true,
			measure: 'count',
			countOf: 'subAccount',
		},
		pageSize: 5000,
	},
	'cost getSummary': {
		parameters: {
			resource: 'cost',
			operation: 'getSummary',
			dateRange: 'last30Days',
			options: { costBasis: 'billed' },
		},
		path: '/v1/costs/summary',
		qs: { dateRange: 'last30Days', costBasis: 'billed' },
	},
	'costAlert get': {
		parameters: {
			resource: 'costAlert',
			operation: 'get',
			costAlertId: locator('id', ALERT),
		},
		path: `/v1/cost-alerts/${ALERT}`,
		qs: {},
	},
	'costAlert getAll': {
		parameters: { resource: 'costAlert', operation: 'getAll', workspaceId: locator('id', WORKSPACE) },
		path: '/v1/cost-alerts',
		qs: { workspaceId: WORKSPACE },
		pageSize: 100,
	},
	'costAlert listFirings': {
		parameters: {
			resource: 'costAlert',
			operation: 'listFirings',
			costAlertId: locator('id', ALERT),
		},
		path: `/v1/cost-alerts/${ALERT}/firings`,
		qs: {},
		pageSize: 100,
	},
	'costReport get': {
		parameters: {
			resource: 'costReport',
			operation: 'get',
			costReportId: locator('id', REPORT),
		},
		path: `/v1/cost-reports/${REPORT}`,
		qs: {},
	},
	'costReport getAll': {
		parameters: {
			resource: 'costReport',
			operation: 'getAll',
			workspaceId: locator('id', WORKSPACE),
			filters: { folderId: 'fld_AAAAAAAAAAAAAAAAAAAAAA' },
		},
		path: '/v1/cost-reports',
		qs: { workspaceId: WORKSPACE, folderId: 'fld_AAAAAAAAAAAAAAAAAAAAAA' },
		pageSize: 100,
	},
	'costReport getData': {
		parameters: {
			resource: 'costReport',
			operation: 'getData',
			costReportId: locator('id', REPORT),
		},
		path: `/v1/cost-reports/${REPORT}/data`,
		qs: {},
	},
	'connection get': {
		parameters: { resource: 'connection', operation: 'get', connectionId: locator('id', CONNECTION) },
		path: `/v1/connections/${CONNECTION}`,
		qs: {},
	},
	'connection getAll': {
		parameters: { resource: 'connection', operation: 'getAll', filters: { categories: ['cloud', 'platform'] } },
		path: '/v1/connections',
		qs: { categories: ['cloud', 'platform'] },
		pageSize: 100,
	},
	'workspace get': {
		parameters: { resource: 'workspace', operation: 'get', workspaceId: locator('id', WORKSPACE) },
		path: `/v1/workspaces/${WORKSPACE}`,
		qs: {},
	},
	'workspace getAll': {
		parameters: { resource: 'workspace', operation: 'getAll' },
		path: '/v1/workspaces',
		qs: {},
		pageSize: 100,
	},
};

// The next link as the API writes it: absolute, on its own host, carrying the request's filters.
function nextLink(path: string, qs: IDataObject, page: number, limit: number): string {
	const url = new URL(path, 'https://api.costnative.com');
	for (const [key, value] of Object.entries({ ...qs, page, limit })) {
		for (const item of Array.isArray(value) ? value : [value]) {
			url.searchParams.append(key, String(item));
		}
	}
	return url.toString();
}

// What a query looks like once read back from a link: every value a string, repeated keys a list.
function asLinkQuery(qs: IDataObject): IDataObject {
	return Object.fromEntries(
		Object.entries(qs).map(([key, value]) => [
			key,
			Array.isArray(value) ? value.map(String) : String(value),
		]),
	);
}

describe('each read operation', () => {
	it('covers every operation the node offers', () => {
		const offered = node.description.properties
			.filter((p) => p.name === 'operation')
			.flatMap((p) =>
				(p.options as Array<{ value: string }>).map(
					(o) => `${(p.displayOptions?.show?.resource as string[])[0]} ${o.value}`,
				),
			);
		expect(offered.sort()).toEqual(Object.keys(operations).sort());
	});

	it('anomaly getAll with no status chosen asks for every one', async () => {
		const { context, requests } = executeContext(
			{ resource: 'anomaly', operation: 'getAll', returnAll: true, filters: { statuses: [] } },
			[{ links: { self: 'first', next: null }, data: [] }],
		);

		await node.execute.call(context);

		expect(requests).toHaveLength(1);
		expect(requests[0].options.qs).toEqual({ limit: 100 });
	});

	for (const [name, op] of Object.entries(operations)) {
		if (op.pageSize === undefined) {
			it(`${name} sends GET ${op.path} with its query`, async () => {
				const body = { id: 'x', name: 'one object' };
				const { context, requests } = executeContext(op.parameters, [body]);

				const [items] = await node.execute.call(context);

				expect(requests).toHaveLength(1);
				expect(requests[0].credential).toBe('costnativeApi');
				expect(requests[0].options).toMatchObject({
					method: 'GET',
					baseURL: 'https://api.costnative.test',
					url: op.path,
					json: true,
					timeout: 60_000,
					headers: { 'User-Agent': `n8n-nodes-costnative/${version}` },
				});
				expect(requests[0].options.qs).toEqual(op.qs);
				expect(items).toEqual([{ json: body, pairedItem: { item: 0 } }]);
			});
		} else {
			const pageSize = op.pageSize;
			it(`${name} sends GET ${op.path} with its query and pages through links.next`, async () => {
				const next = nextLink(op.path, op.qs, 2, pageSize);
				const { context, requests } = executeContext({ ...op.parameters, returnAll: true }, [
					{ links: { self: 'first', next }, data: [{ id: 1 }, { id: 2 }] },
					{ links: { self: next, next: null }, data: [{ id: 3 }] },
				]);

				const [items] = await node.execute.call(context);

				expect(requests).toHaveLength(2);
				for (const request of requests) {
					expect(request.credential).toBe('costnativeApi');
					// The next page goes to the credential's base URL, not to the link's host.
					expect(request.options).toMatchObject({
						method: 'GET',
						baseURL: 'https://api.costnative.test',
						url: op.path,
						arrayFormat: 'repeat',
						timeout: 60_000,
					});
				}
				expect(requests[0].options.qs).toEqual({ ...op.qs, limit: pageSize });
				expect(requests[1].options.qs).toEqual(asLinkQuery({ ...op.qs, page: 2, limit: pageSize }));
				expect(items).toEqual([1, 2, 3].map((id) => ({ json: { id }, pairedItem: { item: 0 } })));
			});
		}
	}
});

describe('an id', () => {
	const ids: Array<[string, Record<string, unknown>, string, string, string]> = [
		['budgetId', { resource: 'budget', operation: 'get' }, '/v1/budgets/', BUDGET, `https://app.costnative.com/budgets/${BUDGET}?ws=${WORKSPACE}`],
		['connectionId', { resource: 'connection', operation: 'get' }, '/v1/connections/', CONNECTION, `https://app.costnative.com/settings/integrations/aws/${CONNECTION}`],
		['costAlertId', { resource: 'costAlert', operation: 'get' }, '/v1/cost-alerts/', ALERT, `https://app.costnative.com/alerts?ws=${WORKSPACE}&alert=${ALERT}&tab=rules`],
		['costReportId', { resource: 'costReport', operation: 'get' }, '/v1/cost-reports/', REPORT, `https://app.costnative.com/cost-reports/${REPORT}?ws=${WORKSPACE}#chart`],
		['workspaceId', { resource: 'workspace', operation: 'get' }, '/v1/workspaces/', WORKSPACE, `https://app.costnative.com/settings/workspaces/${WORKSPACE}?ws=wsp_BBBBBBBBBBBBBBBBBBBBBB`],
	];

	it.each(ids)('%s reaches the path from the list, from an address and as text', async (name, parameters, path, id, address) => {
		for (const [mode, value] of [['list', id], ['url', address], ['id', ` ${id} `]] as const) {
			const { context, requests } = executeContext({ ...parameters, [name]: locator(mode, value) }, [{ id }]);

			await node.execute.call(context);

			expect(requests[0].options.url, mode).toBe(`${path}${id}`);
		}
	});

	it.each(ids)('%s opens on the list, and its list can be searched', (name) => {
		const fields = node.description.properties.filter((p) => p.name === name);
		expect(fields.length).toBeGreaterThan(0);
		for (const field of fields) {
			expect(field.type).toBe('resourceLocator');
			expect(field.default).toEqual({ mode: 'list', value: '' });
			expect(field.modes?.map((mode) => mode.name)).toEqual(['list', 'url', 'id']);
			const { searchListMethod, searchable } = field.modes?.[0].typeOptions ?? {};
			expect(searchable).toBe(true);
			expect(Object.keys(node.methods.listSearch)).toContain(searchListMethod);
		}
	});

	// n8n marks the field when the whole text does not match the mode's validation.
	it.each(ids)('%s takes in the editor what it can read, and nothing else', (name, _parameters, _path, id, address) => {
		const accepts = (mode: string, value: string) =>
			(locatorMode(name, mode).validation ?? []).every((rule) =>
				new RegExp(`^${(rule as INodePropertyRegexValidation).properties.regex}$`).test(value),
			);

		expect(accepts('url', address)).toBe(true);
		expect(accepts('id', id)).toBe(true);
		expect(accepts('url', 'https://app.costnative.com/overview')).toBe(false);
		expect(accepts('url', id)).toBe(false);
		expect(accepts('id', address)).toBe(false);
		expect(accepts('id', `${id}A`)).toBe(false);
		expect(accepts('id', `usr_${id.slice(-22)}`)).toBe(false);
	});

	it.each([
		['an address of another page', 'https://app.costnative.com/overview'],
		// The id of a firing starts as the id of its alert does.
		['the id of a firing', `https://app.costnative.com/alerts?event=alrt_evt_${'A'.repeat(22)}`],
	])('is not read from %s', async (_, address) => {
		const { context, requests } = executeContext(
			{ resource: 'costAlert', operation: 'get', costAlertId: locator('url', address) },
			[],
		);

		await expect(node.execute.call(context)).rejects.toThrow(/invalid/);
		expect(requests).toHaveLength(0);
	});

	it('is required, so a picker nobody chose from sends nothing', async () => {
		const { context, requests } = executeContext(
			{ resource: 'budget', operation: 'get', budgetId: locator('list', '') },
			[],
		);

		await expect(node.execute.call(context)).rejects.toThrow(/budgetId is required/);
		expect(requests).toHaveLength(0);
	});

	it('names the workspace of a listing', async () => {
		const { context, requests } = executeContext(
			{
				resource: 'costAlert',
				operation: 'getAll',
				returnAll: true,
				workspaceId: locator('url', `https://app.costnative.com/alerts?ws=${WORKSPACE}`),
			},
			[{ data: [], links: { next: null } }],
		);

		await node.execute.call(context);

		expect(requests[0].options.qs).toEqual({ workspaceId: WORKSPACE, limit: 100 });
	});
});

describe('a picker', () => {
	const search = node.methods?.listSearch ?? {};
	const inWorkspace = { workspaceId: locator('list', WORKSPACE) };
	const pickers: Array<[keyof typeof search, string, Record<string, unknown>, IDataObject]> = [
		['searchBudgets', '/v1/budgets', {}, {}],
		['searchConnections', '/v1/connections', {}, {}],
		['searchCostAlerts', '/v1/cost-alerts', inWorkspace, { workspaceId: WORKSPACE }],
		['searchCostReports', '/v1/cost-reports', inWorkspace, { workspaceId: WORKSPACE }],
		['searchWorkspaces', '/v1/workspaces', {}, {}],
	];

	it.each(pickers)('%s lists names from %s, a page at a time', async (method, path, parameters, qs) => {
		const next = nextLink(path, qs, 2, 100);
		const { context, requests } = searchContext(parameters, [
			{ data: [{ id: 'a', name: 'First', currency: 'EUR' }], links: { next } },
			{ data: [{ id: 'b', name: 'Second' }], links: { next: null } },
		]);

		const first = await search[method].call(context);
		expect(first.results).toEqual([{ name: 'First', value: 'a' }]);
		expect(first.paginationToken).toEqual(expect.any(String));
		const second = await search[method].call(context, undefined, first.paginationToken);
		expect(second).toEqual({ results: [{ name: 'Second', value: 'b' }] });

		expect(requests.map((r) => [r.options.method, r.options.baseURL, r.options.url])).toEqual([
			['GET', 'https://api.costnative.test', path],
			['GET', 'https://api.costnative.test', path],
		]);
		expect(requests[0].options.qs).toEqual({ ...qs, limit: 100 });
		expect(requests[1].options.qs).toEqual(asLinkQuery({ ...qs, page: 2, limit: 100 }));
	});

	it.each(pickers)('%s searches by name, on every page', async (method, path, parameters, qs) => {
		const next = nextLink(path, { ...qs, search: 'prod eu' }, 2, 100);
		const { context, requests } = searchContext(parameters, [
			{ data: [{ id: 'a', name: 'Prod EU' }], links: { next } },
			{ data: [], links: { next: null } },
		]);

		const { paginationToken } = await search[method].call(context, ' prod eu ');
		await search[method].call(context, ' prod eu ', paginationToken);

		expect(requests[0].options.qs).toEqual({ ...qs, search: 'prod eu', limit: 100 });
		expect(requests[1].options.qs).toMatchObject({ search: 'prod eu', page: '2' });
	});

	it.each(pickers)('%s answers an empty list when nothing is there', async (method, path, parameters, qs) => {
		// Even a next link leads nowhere after an empty page.
		const { context } = searchContext(parameters, [
			{ data: [], links: { next: nextLink(path, qs, 2, 100) } },
		]);

		await expect(search[method].call(context, '')).resolves.toEqual({ results: [] });
	});

	it.each(['searchCostAlerts', 'searchCostReports'] as const)(
		'%s asks for the workspace first',
		async (method) => {
			for (const parameters of [{}, { workspaceId: locator('list', '') }]) {
				const { context, requests } = searchContext(parameters, []);

				await expect(search[method].call(context)).rejects.toThrow('Choose a workspace first');
				expect(requests).toHaveLength(0);
			}
		},
	);

	it('says what the API said when it refuses the list', async () => {
		const { context } = searchContext({}, [
			Object.assign(new Error('Request failed with status code 403'), {
				httpCode: '403',
				response: {
					status: 403,
					data: { title: 'Forbidden', status: 403, code: 'forbidden', detail: 'The token needs viewBudgets.' },
				},
			}),
		]);

		await expect(search.searchBudgets.call(context)).rejects.toMatchObject({
			httpCode: '403',
			description: 'The token needs viewBudgets.',
		});
	});

	// The API lists cost alerts and cost reports of one workspace only, so where one is picked from a
	// list the node asks for the workspace, and nowhere else.
	it.each([
		['costAlert', 'costAlertId', ['get', 'listFirings']],
		['costReport', 'costReportId', ['get', 'getData']],
	])('of a %s comes with the workspace to list, only while the list is used', (resource, idName, operation) => {
		const names = node.description.properties.map((p) => p.name);
		const field = node.description.properties.find(
			(p) => p.name === 'workspaceId' && p.displayOptions?.show?.[`/${idName}.mode`] !== undefined,
		);

		expect(field?.displayOptions?.show).toEqual({
			resource: [resource],
			operation,
			[`/${idName}.mode`]: ['list'],
		});
		expect(field?.required ?? false).toBe(false);
		// What n8n itself shows for a node nobody has filled in, and once the id is given as text.
		const shown = (parameters: INodeParameters) =>
			Object.keys(
				NodeHelpers.getNodeParameters(
					node.description.properties,
					{ resource, operation: operation[0], ...parameters },
					true,
					false,
					null,
					node.description,
				) ?? {},
			);
		expect(shown({})).toContain('workspaceId');
		expect(shown({ [idName]: locator('id', 'x') })).not.toContain('workspaceId');
		expect(names.indexOf('workspaceId')).toBeLessThan(names.indexOf(idName));
		const picker = node.description.properties.find((p) => p.name === idName);
		expect(picker?.typeOptions?.loadOptionsDependsOn).toEqual(['workspaceId.value']);
	});
});

describe('Simplify', () => {
	const objects = Object.entries(operations).filter(([name]) => / (get|getAll|listFirings)$/.test(name));
	// More fields than an object of the API has, the ones a simplified answer may keep among them.
	const whole = () => {
		const kept = ['id', 'name', 'status', 'currency', 'workspaceId', 'createdAt', 'updatedAt'];
		return Object.fromEntries([...kept, ...Array.from({ length: 30 }, (_, i) => `field${i}`)].map((key) => [key, key]));
	};
	const run = async (op: Operation, simplify?: boolean) => {
		const answer = op.pageSize === undefined ? whole() : { data: [whole(), whole()], links: { next: null } };
		const { context } = executeContext(
			{ ...op.parameters, returnAll: true, ...(simplify === undefined ? {} : { simplify }) },
			[answer],
		);
		const [items] = await node.execute.call(context);
		return items.map((item) => item.json);
	};

	it.each(objects)('%s answers at most ten fields unless it is switched off', async (_, op) => {
		const count = op.pageSize === undefined ? 1 : 2;

		const simplified = await run(op);
		expect(simplified).toHaveLength(count);
		for (const json of simplified) {
			expect(json).toHaveProperty('id', 'id');
			expect(Object.keys(json).length).toBeLessThanOrEqual(10);
			expect(json).not.toHaveProperty('field0');
		}
		expect(await run(op, false)).toEqual(Array.from({ length: count }, whole));
	});

	it('keeps a null and leaves out what the API did not send', async () => {
		const { context } = executeContext(
			{ resource: 'budget', operation: 'get', budgetId: locator('id', BUDGET) },
			[{ id: BUDGET, currentSpend: null, lines: [] }],
		);

		expect((await node.execute.call(context))[0][0].json).toEqual({ id: BUDGET, currentSpend: null });
	});

	it.each(['cost query', 'cost getSummary', 'costReport getData'])('is not offered by %s, whose figures are the answer', (name) => {
		const [resource, operation] = name.split(' ');
		const offered = node.description.properties.some(
			(p) =>
				p.name === 'simplify' &&
				p.displayOptions?.show?.resource?.includes(resource) &&
				p.displayOptions.show.operation?.includes(operation),
		);
		expect(offered).toBe(false);
	});
});

describe('paging', () => {
	const page = (ids: number[], next: string | null) => ({
		links: { self: 'self', next },
		data: ids.map((id) => ({ id })),
	});
	const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

	it('asks for no more than the limit and stops once it has that many', async () => {
		const { context, requests } = executeContext(
			{ resource: 'workspace', operation: 'getAll', returnAll: false, limit: 3 },
			[page([1, 2, 3], nextLink('/v1/workspaces', {}, 2, 3))],
		);

		const [items] = await node.execute.call(context);

		expect(requests).toHaveLength(1);
		expect(requests[0].options.qs).toEqual({ limit: 3 });
		expect(items.map((i) => i.json.id)).toEqual([1, 2, 3]);
	});

	it('reads further pages until the limit and trims the last one', async () => {
		const { context, requests } = executeContext(
			{ resource: 'workspace', operation: 'getAll', returnAll: false, limit: 150 },
			[
				page(range(1, 100), nextLink('/v1/workspaces', {}, 2, 100)),
				page(range(101, 100), nextLink('/v1/workspaces', {}, 3, 100)),
			],
		);

		const [items] = await node.execute.call(context);

		expect(requests).toHaveLength(2);
		expect(requests[0].options.qs).toEqual({ limit: 100 });
		expect(items).toHaveLength(150);
		expect(items[149].json.id).toBe(150);
	});

	it('stops at an empty page even if it links a next one', async () => {
		const { context, requests } = executeContext(
			{ resource: 'workspace', operation: 'getAll', returnAll: true },
			[page([], nextLink('/v1/workspaces', {}, 2, 100))],
		);

		const [items] = await node.execute.call(context);

		expect(requests).toHaveLength(1);
		expect(items).toEqual([]);
	});

	it('fails instead of looping when the API links the same page twice', async () => {
		const loop = nextLink('/v1/workspaces', {}, 2, 100);
		const { context } = executeContext(
			{ resource: 'workspace', operation: 'getAll', returnAll: true },
			[page([1], loop), page([2], loop), page([3], loop)],
		);

		await expect(node.execute.call(context)).rejects.toThrow(/twice/);
	});

	it('names the item whose listing links the same page twice', async () => {
		const loop = nextLink('/v1/workspaces', {}, 2, 100);
		const { context, requests } = executeContext(
			[
				{ resource: 'workspace', operation: 'get', workspaceId: WORKSPACE },
				{ resource: 'workspace', operation: 'getAll', returnAll: true },
			],
			[{ id: WORKSPACE }, page([1], loop), page([2], loop)],
		);

		const error = await failure(context);

		expect(requests).toHaveLength(3);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({
			message: `The Costnative API returned the page ${loop} twice while listing /v1/workspaces`,
			context: { itemIndex: 1 },
		});
	});
});

describe('cost data version', () => {
	const VERSION = '3f2a9c0d1e4b5a68';
	const NEW_VERSION = '9b8c7d6e5f4a3b2c';
	const costs = operations['cost query'];
	const link = (pageNumber: number, version?: string) =>
		nextLink(
			costs.path,
			version === undefined ? costs.qs : { ...costs.qs, dataVersion: version },
			pageNumber,
			5000,
		);
	const costPage = (ids: number[], version: string | undefined, next: string | null) => ({
		links: { self: 'self', next },
		data: ids.map((id) => ({ id })),
		...(version === undefined ? {} : { meta: { dataVersion: version, totalRowCount: 10_001 } }),
	});
	const DETAIL = 'The data changed since page 1.';
	// The error n8n raises for an HTTP error answer: the status, and the parsed problem body.
	const problem = (status: number, code: string) =>
		Object.assign(new Error(`Request failed with status code ${status}`), {
			httpCode: String(status),
			response: {
				status,
				data: { title: 'Conflict', status, code, detail: DETAIL },
			},
		});
	const conflict = () => problem(409, 'conflict');

	it("cost query returnAll sends the first page's dataVersion with every later page", async () => {
		const { context, requests } = executeContext({ ...costs.parameters, returnAll: true }, [
			// The API's link carries dataVersion only when the request sent it.
			costPage([1, 2], VERSION, link(2)),
			costPage([3, 4], VERSION, link(3, VERSION)),
			costPage([5], VERSION, null),
		]);

		const [items] = await node.execute.call(context);

		expect(requests).toHaveLength(3);
		expect(requests[0].options.qs).toEqual({ ...costs.qs, limit: 5000 });
		expect(requests[1].options.qs).toEqual(
			asLinkQuery({ ...costs.qs, page: 2, limit: 5000, dataVersion: VERSION }),
		);
		expect(requests[2].options.qs).toEqual(
			asLinkQuery({ ...costs.qs, page: 3, limit: 5000, dataVersion: VERSION }),
		);
		expect(items.map((i) => i.json.id)).toEqual([1, 2, 3, 4, 5]);
	});

	it('cost query returnAll reads again from page 1 when a page answers 409 conflict', async () => {
		const { context, requests } = executeContext({ ...costs.parameters, returnAll: true }, [
			costPage([1, 2], VERSION, link(2)),
			conflict(),
			costPage([10, 11], NEW_VERSION, link(2)),
			costPage([12], NEW_VERSION, null),
		]);

		const [items] = await node.execute.call(context);

		expect(requests).toHaveLength(4);
		expect(requests[1].options.qs).toMatchObject({ dataVersion: VERSION });
		// The second walk starts from page 1 without a version and pins the new one.
		expect(requests[2].options.qs).toEqual({ ...costs.qs, limit: 5000 });
		expect(requests[3].options.qs).toEqual(
			asLinkQuery({ ...costs.qs, page: 2, limit: 5000, dataVersion: NEW_VERSION }),
		);
		expect(items.map((i) => i.json.id)).toEqual([10, 11, 12]);
	});

	it('cost query returnAll fails after repeated conflicts', async () => {
		const walks = () => [costPage([1, 2], VERSION, link(2)), conflict()];
		const { context, requests } = executeContext({ ...costs.parameters, returnAll: true }, [
			...walks(),
			...walks(),
			...walks(),
		]);

		await expect(node.execute.call(context)).rejects.toThrow(/kept changing/);
		expect(requests).toHaveLength(6);
	});

	it('names the item whose cost data kept changing', async () => {
		const walks = () => [costPage([1, 2], VERSION, link(2)), conflict()];
		const { context, requests } = executeContext(
			[
				{ resource: 'workspace', operation: 'get', workspaceId: WORKSPACE },
				{ ...costs.parameters, returnAll: true },
			],
			[{ id: WORKSPACE }, ...walks(), ...walks(), ...walks()],
		);

		const error = await failure(context);

		expect(requests).toHaveLength(7);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({
			message:
				'The Costnative cost data kept changing while /v1/costs was read: a provider sync landed during each of 3 reads',
			context: { itemIndex: 1 },
		});
	});

	it('cost query returns no partial rows after repeated conflicts when the node continues on fail', async () => {
		const walks = () => [costPage([1, 2], VERSION, link(2)), conflict()];
		const { context } = executeContext({ ...costs.parameters, returnAll: true }, [
			...walks(),
			...walks(),
			...walks(),
		]);
		(context as unknown as { continueOnFail: () => boolean }).continueOnFail = () => true;

		const [items] = await node.execute.call(context);

		expect(items).toEqual([
			{
				json: {
					error:
						'The Costnative cost data kept changing while /v1/costs was read: a provider sync landed during each of 3 reads: Run the node again once the sync has finished.',
				},
				pairedItem: { item: 0 },
			},
		]);
	});

	it('cost query with a limit spanning two pages pins the second page too', async () => {
		const { context, requests } = executeContext(
			{ ...costs.parameters, returnAll: false, limit: 7000 },
			[costPage([1, 2], VERSION, link(2)), costPage([3], VERSION, null)],
		);

		const [items] = await node.execute.call(context);

		expect(requests).toHaveLength(2);
		expect(requests[1].options.qs).toMatchObject({ dataVersion: VERSION });
		expect(items).toHaveLength(3);
	});

	it('cost query sends no dataVersion when one page holds every row', async () => {
		const { context, requests } = executeContext({ ...costs.parameters, returnAll: true }, [
			costPage([1], VERSION, null),
		]);

		await node.execute.call(context);

		expect(requests).toHaveLength(1);
		expect(requests[0].options.qs).not.toHaveProperty('dataVersion');
	});

	// What NodeApiError in the installed n8n-workflow makes of each status; literals, as FORBIDDEN is.
	const INVALID = 'Your request is invalid or could not be processed by the service';

	it.each([
		['a 409 with another code', () => problem(409, 'idempotency_key_reused'), INVALID],
		[
			'a 400',
			() => problem(400, 'validation_failed'),
			'Bad request - please check your parameters',
		],
		[
			'a 503',
			() => problem(503, 'service_unavailable'),
			'Service unavailable - try again later or consider setting this node to retry automatically (in the node settings)',
		],
	])('cost query fails at once on %s instead of reading again', async (_, error, message) => {
		const { context, requests } = executeContext({ ...costs.parameters, returnAll: true }, [
			costPage([1, 2], VERSION, link(2)),
			error(),
			costPage([1, 2], VERSION, null),
		]);

		const thrown = await failure(context);

		expect(requests).toHaveLength(2);
		expect(thrown).toBeInstanceOf(NodeOperationError);
		expect(thrown).toMatchObject({ message, description: DETAIL, context: { itemIndex: 0 } });
	});

	it.each([
		['anomaly getAll', '/v1/anomalies'],
		['budget getAll', '/v1/budgets'],
	])('%s neither sends a dataVersion nor reads again on a conflict', async (name, path) => {
		const op = operations[name];
		// Even a listing page that carried a version would not be pinned to it.
		const listPage = (ids: number[], next: string | null) => costPage(ids, VERSION, next);
		const pinned = executeContext({ ...op.parameters, returnAll: true }, [
			listPage([1], nextLink(path, op.qs, 2, 100)),
			listPage([2], null),
		]);

		await node.execute.call(pinned.context);

		expect(pinned.requests).toHaveLength(2);
		expect(pinned.requests[1].options.qs).not.toHaveProperty('dataVersion');

		const conflicted = executeContext({ ...op.parameters, returnAll: true }, [
			listPage([1], nextLink(path, op.qs, 2, 100)),
			conflict(),
			listPage([1], null),
		]);

		const thrown = await failure(conflicted.context);

		expect(conflicted.requests).toHaveLength(2);
		expect(thrown).toBeInstanceOf(NodeOperationError);
		expect(thrown).toMatchObject({
			message: INVALID,
			description: DETAIL,
			context: { itemIndex: 0 },
		});
	});
});

describe('errors', () => {
	it('refuses a date it cannot read before calling the API', async () => {
		const { context, requests } = executeContext(
			{
				resource: 'cost',
				operation: 'getSummary',
				dateRange: 'custom',
				startDate: 'last month',
				endDate: '2026-09-30',
				options: {},
			},
			[],
		);

		await expect(node.execute.call(context)).rejects.toThrow(/Start Date must be a date/);
		expect(requests).toHaveLength(0);
	});

	it.each([
		['budgetId', { resource: 'budget', operation: 'get', budgetId: '  ' }],
		['workspaceId', { resource: 'costAlert', operation: 'getAll', workspaceId: '' }],
	])('refuses a blank %s before calling the API', async (name, parameters) => {
		const { context, requests } = executeContext(parameters, []);

		await expect(node.execute.call(context)).rejects.toThrow(`${name} is required`);
		expect(requests).toHaveLength(0);
	});

	it('escapes an ID before putting it in the path', async () => {
		const { context, requests } = executeContext(
			{ resource: 'budget', operation: 'get', budgetId: 'bud_1/../x?expand=all' },
			[{ id: 'bud_1' }],
		);

		await node.execute.call(context);

		expect(requests).toHaveLength(1);
		expect(requests[0].options.url).toBe('/v1/budgets/bud_1%2F..%2Fx%3Fexpand%3Dall');
	});

	it('fails the node on an API error', async () => {
		const { context } = executeContext(
			{ resource: 'workspace', operation: 'get', workspaceId: WORKSPACE },
			[forbidden()],
		);

		const error = await failure(context);

		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({ message: FORBIDDEN, context: { itemIndex: 0 } });
	});

	it('names the item that failed when a later item fails the node', async () => {
		const get = { resource: 'workspace', operation: 'get', workspaceId: WORKSPACE };
		const { context, requests } = executeContext([get, get], [{ id: WORKSPACE }, forbidden()]);

		const error = await failure(context);

		expect(requests).toHaveLength(2);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({ message: FORBIDDEN, context: { itemIndex: 1 } });
	});

	it('returns the error as an item when the node continues on fail', async () => {
		const { context } = executeContext(
			{ resource: 'workspace', operation: 'get', workspaceId: WORKSPACE },
			[new Error('Request failed with status code 403')],
		);
		(context as unknown as { continueOnFail: () => boolean }).continueOnFail = () => true;

		const [items] = await node.execute.call(context);

		expect(items).toEqual([
			{ json: { error: 'Request failed with status code 403' }, pairedItem: { item: 0 } },
		]);
	});
});

describe('problem details', () => {
	const costs = operations['cost query'];
	const GROUP_BY_REASON = 'groupBy must be one of ServiceName, ResourceId, Region, Tag:<key>';
	const VALIDATION = {
		title: 'Bad Request',
		status: 400,
		code: 'validation_failed',
		detail: 'One or more validation errors occurred.',
		errors: [{ field: 'groupBy', reason: GROUP_BY_REASON }],
	};
	// The detail, then each field reason the detail does not already state, as the clients compose it.
	const VALIDATION_TEXT = `One or more validation errors occurred.; groupBy: ${GROUP_BY_REASON}`;
	const BAD_REQUEST = 'Bad request - please check your parameters';

	// The error axios raises for an HTTP error answer, as httpRequestWithAuthentication throws it: its
	// fields, and its class name, by which NodeApiError reads the status. A stand-in, because the
	// node's lint refuses an import of axios, which is not one of its dependencies.
	class AxiosError extends Error {
		readonly isAxiosError = true;
		readonly code: string;
		readonly status: number;
		readonly response: { status: number; statusText: string; headers: IDataObject; data: unknown };

		constructor(status: number, data: unknown) {
			super(`Request failed with status code ${status}`);
			this.name = 'AxiosError';
			this.code = status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST';
			this.status = status;
			this.response = { status, statusText: '', headers: {}, data };
		}
	}
	const axiosError = (status: number, data: unknown) => new AxiosError(status, data);
	const continuing = (context: IExecuteFunctions) => {
		(context as unknown as { continueOnFail: () => boolean }).continueOnFail = () => true;
		return context;
	};

	it('cost query fails with the detail and the refused field of a 400', async () => {
		const { context } = executeContext({ ...costs.parameters, returnAll: true }, [
			axiosError(400, VALIDATION),
		]);

		const error = await failure(context);

		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({
			message: BAD_REQUEST,
			description: VALIDATION_TEXT,
			context: { itemIndex: 0 },
		});
	});

	it('cost query outputs the detail and the refused field of a 400 when the node continues on fail', async () => {
		const { context } = executeContext({ ...costs.parameters, returnAll: true }, [
			axiosError(400, VALIDATION),
		]);

		const [items] = await node.execute.call(continuing(context));

		expect(items).toEqual([
			{ json: { error: `${BAD_REQUEST}: ${VALIDATION_TEXT}` }, pairedItem: { item: 0 } },
		]);
	});

	it.each([
		[
			'a 403 naming the missing capability',
			axiosError(403, {
				title: 'Forbidden',
				status: 403,
				code: 'forbidden',
				detail: "The API token lacks the capability 'costs:read'.",
			}),
			FORBIDDEN,
			"The API token lacks the capability 'costs:read'.",
		],
		[
			'a 400 whose detail already states the field reason',
			axiosError(400, {
				...VALIDATION,
				detail: `${GROUP_BY_REASON}.`,
				errors: [
					{ field: 'groupBy', reason: GROUP_BY_REASON },
					{ field: null, reason: 'The range may span at most 366 days' },
				],
			}),
			BAD_REQUEST,
			`${GROUP_BY_REASON}.; The range may span at most 366 days`,
		],
		[
			'a 400 whose detail is the reason of two fields',
			axiosError(400, {
				...VALIDATION,
				detail: 'Pick one',
				errors: [
					{ field: 'start', reason: 'Pick one' },
					{ field: 'range', reason: 'pick one' },
					{ field: 'end', reason: 'Too late' },
				],
			}),
			BAD_REQUEST,
			'start, range: Pick one; end: Too late',
		],
		[
			'a 422 with no detail, whose reasons name no field',
			axiosError(422, {
				title: 'Unprocessable Entity',
				status: 422,
				code: 'validation_failed',
				errors: [
					null,
					{ field: 'amount', reason: '' },
					{ field: '', reason: 'The budget amount must be positive' },
				],
			}),
			'Your request is invalid or could not be processed by the service',
			'The budget amount must be positive',
		],
		[
			'a 404 with neither detail nor errors',
			axiosError(404, { title: 'Not Found', status: 404, code: 'not_found', errors: 'none' }),
			'The resource you are requesting could not be found',
			'Not Found',
		],
		[
			'a 400 already wrapped by n8n',
			new NodeApiError(
				{ id: 'n', name: 'n', type: 't', typeVersion: 1, position: [0, 0], parameters: {} },
				axiosError(400, VALIDATION) as unknown as JsonObject,
			),
			BAD_REQUEST,
			VALIDATION_TEXT,
		],
		[
			"a proxy's plain 502",
			axiosError(502, '<html><body>502 Bad Gateway</body></html>'),
			'Bad gateway - the service failed to handle your request',
			'Request failed with status code 502',
		],
	])('workspace get fails on %s', async (_, response, message, description) => {
		const { context } = executeContext(
			{ resource: 'workspace', operation: 'get', workspaceId: WORKSPACE },
			[response],
		);

		const error = await failure(context);

		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({ message, description, context: { itemIndex: 0 } });
	});

	it('cost query reads again from page 1 when a page answers an axios 409 conflict', async () => {
		const VERSION = '3f2a9c0d1e4b5a68';
		const conflict = axiosError(409, {
			title: 'Conflict',
			status: 409,
			code: 'conflict',
			detail: 'The data changed since page 1.',
		});
		const { context, requests } = executeContext({ ...costs.parameters, returnAll: true }, [
			{
				links: { next: nextLink(costs.path, costs.qs, 2, 5000) },
				data: [{ id: 1 }],
				meta: { dataVersion: VERSION },
			},
			conflict,
			{ links: { next: null }, data: [{ id: 10 }], meta: { dataVersion: VERSION } },
		]);

		const [items] = await node.execute.call(context);

		expect(requests).toHaveLength(3);
		expect(items.map((i) => i.json.id)).toEqual([10]);
	});

	it.each([
		['answered with a status', fullResponse(400, VALIDATION)],
		['thrown', axiosError(400, VALIDATION)],
	])(
		'a refusal the trigger reads unless it is gone carries the problem when %s',
		async (_, response) => {
			const { context } = executeContext({}, [response]);

			const error = await costnativeApiRequestUnlessNotFound
				.call(context, 'DELETE', '/v1/notification-channels/app_1')
				.catch((thrown: unknown) => thrown);

			expect(error).toBeInstanceOf(NodeApiError);
			expect(error).toMatchObject({
				message: BAD_REQUEST,
				httpCode: '400',
				description: VALIDATION_TEXT,
			});
		},
	);
});

describe('several input items', () => {
	const getWorkspace = (workspaceId: string) => ({
		resource: 'workspace',
		operation: 'get',
		workspaceId,
	});

	it('reads each item with its own parameters and pairs each output with its item', async () => {
		const { context, requests } = executeContext(
			[getWorkspace('ws_1'), getWorkspace('ws_2')],
			[{ id: 'ws_1' }, { id: 'ws_2' }],
		);

		const [items] = await node.execute.call(context);

		expect(requests.map((r) => r.options.url)).toEqual([
			'/v1/workspaces/ws_1',
			'/v1/workspaces/ws_2',
		]);
		expect(items).toEqual([
			{ json: { id: 'ws_1' }, pairedItem: { item: 0 } },
			{ json: { id: 'ws_2' }, pairedItem: { item: 1 } },
		]);
	});

	it('goes on to the next item after a failed one when the node continues on fail', async () => {
		const { context, requests } = executeContext(
			[getWorkspace('ws_1'), getWorkspace('ws_2'), getWorkspace('ws_3'), getWorkspace('ws_4')],
			[
				{ id: 'ws_1' },
				new Error('Request failed with status code 403'),
				new Error('Request failed with status code 404'),
				{ id: 'ws_4' },
			],
		);
		(context as unknown as { continueOnFail: () => boolean }).continueOnFail = () => true;

		const [items] = await node.execute.call(context);

		expect(requests.map((r) => r.options.url)).toEqual([
			'/v1/workspaces/ws_1',
			'/v1/workspaces/ws_2',
			'/v1/workspaces/ws_3',
			'/v1/workspaces/ws_4',
		]);
		// Each failed item carries its own error, so a workflow can tell why that item failed.
		expect(items).toEqual([
			{ json: { id: 'ws_1' }, pairedItem: { item: 0 } },
			{ json: { error: 'Request failed with status code 403' }, pairedItem: { item: 1 } },
			{ json: { error: 'Request failed with status code 404' }, pairedItem: { item: 2 } },
			{ json: { id: 'ws_4' }, pairedItem: { item: 3 } },
		]);
	});
});

describe('base URL', () => {
	const get = { resource: 'workspace', operation: 'get', workspaceId: WORKSPACE };

	it.each([
		'http://api.costnative.com',
		'http://localhost.example.com',
		'http://127.0.0.1.example.com',
		'http://evillocalhost:5080',
		'http://127.0.0.1@evil.example',
		'ftp://api.costnative.com',
		'not a url',
	])('refuses to send the token to %s', async (baseUrl) => {
		const { context, requests } = executeContext(get, [], { apiToken: 'cf_org_test', baseUrl });

		await expect(node.execute.call(context)).rejects.toThrow(/base URL/);
		expect(requests).toHaveLength(0);
	});

	it('names the first item when it refuses the base URL', async () => {
		const { context, requests } = executeContext([get, get], [], {
			apiToken: 'cf_org_test',
			baseUrl: 'http://api.costnative.com',
		});

		const error = await failure(context);

		expect(requests).toHaveLength(0);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({
			message: 'The Costnative base URL must use https, got "http://api.costnative.com"',
			context: { itemIndex: 0 },
		});
	});

	it.each([
		['', 'https://api.costnative.com'],
		['http://localhost:5080/', 'http://localhost:5080'],
		['http://localhost', 'http://localhost'],
		['http://LOCALHOST:5080', 'http://LOCALHOST:5080'],
		['http://127.0.0.1:5080', 'http://127.0.0.1:5080'],
		['http://[::1]:5080', 'http://[::1]:5080'],
		['https://api.costnative.com/', 'https://api.costnative.com'],
		['https://gateway.example/a//b///', 'https://gateway.example/a//b'],
	])('reads "%s" as %s', async (baseUrl, expected) => {
		const { context, requests } = executeContext(get, [{ id: WORKSPACE }], {
			apiToken: 'cf_org_test',
			baseUrl,
		});

		await node.execute.call(context);

		expect(requests[0].options.baseURL).toBe(expected);
	});

	it('reads a base URL with a long run of slashes in linear time', async () => {
		const { context } = executeContext(get, [{ id: WORKSPACE }], {
			apiToken: 'cf_org_test',
			baseUrl: `https://gateway.example${'/'.repeat(100_000)}a`,
		});
		const started = performance.now();

		await node.execute.call(context);

		expect(performance.now() - started).toBeLessThan(1_000);
	});
});
