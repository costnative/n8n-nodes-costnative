import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeError, NodeOperationError } from 'n8n-workflow';

import {
	CREDENTIAL_NAME,
	costnativeApiRequest,
	costnativeApiRequestAllItems,
	LIST_PAGE_SIZE,
} from '../shared/transport';
import { costnativeProperties } from './descriptions';
import {
	searchBudgets,
	searchConnections,
	searchCostAlerts,
	searchCostReports,
	searchWorkspaces,
} from './search';
import { simplify, type SimplifiedObject } from './simplify';

// Cost rows come 5,000 at a time, every other listing's objects LIST_PAGE_SIZE.
const COST_ROW_PAGE_SIZE = 5000;

const CUSTOM_RANGE = 'custom';

interface Request {
	path: string;
	qs: IDataObject;
	/** The largest page of a paginated listing; undefined for a single object. */
	maxPageSize?: number;
	/** Whether every later page is pinned to the first page's dataVersion. */
	pinDataVersion?: boolean;
	/** The kind of object answered, where the node offers to simplify it. */
	object?: SimplifiedObject;
}

function stringParameter(this: IExecuteFunctions, name: string, itemIndex: number): string {
	// A picker's value is the id in the list, in the address or in the text, whichever was given.
	const value = String(
		this.getNodeParameter(name, itemIndex, '', { extractValue: true }),
	).trim();
	if (value === '') {
		throw new NodeOperationError(this.getNode(), `${name} is required`, { itemIndex });
	}
	return value;
}

function id(this: IExecuteFunctions, name: string, itemIndex: number): string {
	return encodeURIComponent(stringParameter.call(this, name, itemIndex));
}

// The API takes calendar dates; n8n's date picker and expressions give ISO timestamps, whose first
// ten characters are that date.
function toDate(this: IExecuteFunctions, value: unknown, label: string, itemIndex: number): string {
	const date = String(value ?? '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
		throw new NodeOperationError(this.getNode(), `${label} must be a date such as 2026-10-01`, {
			itemIndex,
		});
	}
	return date;
}

function list(value: unknown): string[] {
	return String(value ?? '')
		.split(',')
		.map((part) => part.trim())
		.filter((part) => part !== '');
}

// Copies the set options into the query: an empty string or list is left to the API default, and the
// two comma-separated options become repeated keys, as a list does.
function optionsQuery(
	this: IExecuteFunctions,
	options: IDataObject,
	itemIndex: number,
): IDataObject {
	const qs: IDataObject = {};
	for (const [key, value] of Object.entries(options)) {
		if (
			value === '' ||
			value === undefined ||
			value === null ||
			(Array.isArray(value) && value.length === 0)
		) {
			continue;
		}
		if (key === 'groupBy' || key === 'connectionIds') {
			const values = list(value);
			if (values.length > 0) {
				qs[key] = values;
			}
		} else if (key === 'startDate' || key === 'endDate') {
			qs[key] = toDate.call(this, value, key, itemIndex);
		} else {
			qs[key] = typeof value === 'string' ? value.trim() : value;
		}
	}
	return qs;
}

function collection(this: IExecuteFunctions, name: string, itemIndex: number): IDataObject {
	return optionsQuery.call(
		this,
		this.getNodeParameter(name, itemIndex, {}) as IDataObject,
		itemIndex,
	);
}

// The API takes a date range's name or its two dates, never both, and no name for a custom one.
function rangeQuery(this: IExecuteFunctions, itemIndex: number): IDataObject {
	const dateRange = stringParameter.call(this, 'dateRange', itemIndex);
	if (dateRange !== CUSTOM_RANGE) {
		return { dateRange };
	}
	return {
		startDate: toDate.call(
			this,
			this.getNodeParameter('startDate', itemIndex),
			'Start Date',
			itemIndex,
		),
		endDate: toDate.call(this, this.getNodeParameter('endDate', itemIndex), 'End Date', itemIndex),
	};
}

function workspaceQuery(this: IExecuteFunctions, itemIndex: number): IDataObject {
	return { workspaceId: stringParameter.call(this, 'workspaceId', itemIndex) };
}

/** The GET request one operation sends for one input item. */
function buildRequest(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Request {
	switch (`${resource}:${operation}`) {
		case 'anomaly:getAll':
			return {
				path: '/v1/anomalies',
				qs: collection.call(this, 'filters', i),
				maxPageSize: LIST_PAGE_SIZE,
				object: 'anomaly',
			};
		case 'budget:get':
			return {
				path: `/v1/budgets/${id.call(this, 'budgetId', i)}`,
				qs: {},
				object: 'budget',
			};
		case 'budget:getAll':
			return {
				path: '/v1/budgets',
				qs: collection.call(this, 'filters', i),
				maxPageSize: LIST_PAGE_SIZE,
				object: 'budget',
			};
		case 'connection:get':
			return {
				path: `/v1/connections/${id.call(this, 'connectionId', i)}`,
				qs: {},
				object: 'connection',
			};
		case 'connection:getAll':
			return {
				path: '/v1/connections',
				qs: collection.call(this, 'filters', i),
				maxPageSize: LIST_PAGE_SIZE,
				object: 'connection',
			};
		case 'cost:query':
			return {
				path: '/v1/costs',
				qs: { ...rangeQuery.call(this, i), ...collection.call(this, 'options', i) },
				maxPageSize: COST_ROW_PAGE_SIZE,
				pinDataVersion: true,
			};
		case 'cost:getSummary':
			return {
				path: '/v1/costs/summary',
				qs: { ...rangeQuery.call(this, i), ...collection.call(this, 'options', i) },
			};
		case 'costAlert:get':
			return {
				path: `/v1/cost-alerts/${id.call(this, 'costAlertId', i)}`,
				qs: {},
				object: 'costAlert',
			};
		case 'costAlert:getAll':
			return {
				path: '/v1/cost-alerts',
				qs: workspaceQuery.call(this, i),
				maxPageSize: LIST_PAGE_SIZE,
				object: 'costAlert',
			};
		case 'costAlert:listFirings':
			return {
				path: `/v1/cost-alerts/${id.call(this, 'costAlertId', i)}/firings`,
				qs: {},
				maxPageSize: LIST_PAGE_SIZE,
				object: 'costAlertFiring',
			};
		case 'costReport:get':
			return {
				path: `/v1/cost-reports/${id.call(this, 'costReportId', i)}`,
				qs: {},
				object: 'costReport',
			};
		case 'costReport:getAll':
			return {
				path: '/v1/cost-reports',
				qs: { ...workspaceQuery.call(this, i), ...collection.call(this, 'filters', i) },
				maxPageSize: LIST_PAGE_SIZE,
				object: 'costReport',
			};
		case 'costReport:getData':
			return { path: `/v1/cost-reports/${id.call(this, 'costReportId', i)}/data`, qs: {} };
		case 'workspace:get':
			return {
				path: `/v1/workspaces/${id.call(this, 'workspaceId', i)}`,
				qs: {},
				object: 'workspace',
			};
		case 'workspace:getAll':
			return {
				path: '/v1/workspaces',
				qs: {},
				maxPageSize: LIST_PAGE_SIZE,
				object: 'workspace',
			};
		default:
			throw new NodeOperationError(
				this.getNode(),
				`The operation "${operation}" is not supported for the resource "${resource}"`,
				{ itemIndex: i },
			);
	}
}

export class Costnative implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Costnative',
		name: 'costnative',
		icon: { light: 'file:../../icons/costnative.svg', dark: 'file:../../icons/costnative.dark.svg' },
		group: ['input'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Read cloud costs, cost reports, budgets, alerts and anomalies from Costnative',
		defaults: {
			name: 'Costnative',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: CREDENTIAL_NAME,
				required: true,
			},
		],
		properties: costnativeProperties,
	};

	methods = {
		listSearch: {
			searchBudgets,
			searchConnections,
			searchCostAlerts,
			searchCostReports,
			searchWorkspaces,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const request = buildRequest.call(this, resource, operation, i);

				let results: IDataObject[];
				if (request.maxPageSize === undefined) {
					results = [await costnativeApiRequest.call(this, 'GET', request.path, request.qs)];
				} else {
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					const limit = returnAll ? undefined : (this.getNodeParameter('limit', i) as number);
					results = await costnativeApiRequestAllItems.call(this, request.path, request.qs, {
						maxPageSize: request.maxPageSize,
						limit,
						pinDataVersion: request.pinDataVersion,
					});
				}

				const { object } = request;
				const simplified = object !== undefined && (this.getNodeParameter('simplify', i) as boolean);
				for (const json of results) {
					returnData.push({
						json: simplified ? simplify(json, object) : json,
						pairedItem: { item: i },
					});
				}
			} catch (error) {
				if (this.continueOnFail()) {
					// The description holds what the API said, such as the field it refused; the message
					// alone is n8n's sentence for the status.
					const { message } = error as Error;
					const description = error instanceof NodeError ? error.description : undefined;
					const text = description ? `${message}: ${description}` : message;
					returnData.push({ json: { error: text }, pairedItem: { item: i } });
					continue;
				}
				const nodeError = new NodeOperationError(this.getNode(), error as Error);
				// Set here, not through the constructor's itemIndex option: handed a NodeOperationError,
				// as the transport throws for its own failures, the constructor returns it unchanged
				// and ignores the option, so the error would name no item.
				nodeError.context.itemIndex = i;
				throw nodeError;
			}
		}

		return [returnData];
	}
}
