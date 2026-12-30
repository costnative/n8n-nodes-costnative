import type { INodeProperties } from 'n8n-workflow';

const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

interface Picker {
	displayName: string;
	name: string;
	/** What an id of this kind starts with. */
	prefix: string;
	searchListMethod: string;
	/** An address of the console that names one, for the placeholder. */
	address: string;
}

const budgetPicker: Picker = {
	displayName: 'Budget',
	name: 'budgetId',
	prefix: 'bud_',
	searchListMethod: 'searchBudgets',
	address: 'https://app.costnative.com/budgets/bud_…',
};
const connectionPicker: Picker = {
	displayName: 'Connection',
	name: 'connectionId',
	prefix: 'prv_',
	searchListMethod: 'searchConnections',
	address: 'https://app.costnative.com/settings/integrations/aws/prv_…',
};
const costAlertPicker: Picker = {
	displayName: 'Cost Alert',
	name: 'costAlertId',
	prefix: 'alrt_',
	searchListMethod: 'searchCostAlerts',
	address: 'https://app.costnative.com/alerts?alert=alrt_…',
};
const costReportPicker: Picker = {
	displayName: 'Cost Report',
	name: 'costReportId',
	prefix: 'crp_',
	searchListMethod: 'searchCostReports',
	address: 'https://app.costnative.com/cost-reports/crp_…',
};
const workspacePicker: Picker = {
	displayName: 'Workspace',
	name: 'workspaceId',
	prefix: 'wsp_',
	searchListMethod: 'searchWorkspaces',
	address: 'https://app.costnative.com/settings/workspaces/wsp_…',
};

const pickerField = (
	{ displayName, name, prefix, searchListMethod, address }: Picker,
	resource: string,
	operation: string[],
	more: Partial<INodeProperties> = {},
): INodeProperties => {
	const id = `${prefix}[\\w-]{22}`;
	const thing = displayName.toLowerCase();
	return {
		displayName,
		name,
		type: 'resourceLocator',
		required: true,
		default: { mode: 'list', value: '' },
		displayOptions: show(resource, operation),
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: `Select a ${thing}...`,
				typeOptions: { searchListMethod, searchable: true },
			},
			{
				displayName: 'By URL',
				name: 'url',
				type: 'string',
				placeholder: `e.g. ${address}`,
				// The first id of this kind in the address, whether its path or its query names it. An id is
				// matched to its end, because the id of a cost alert's firing starts as the alert's does.
				extractValue: {
					type: 'regex',
					regex: `^https?:\\/\\/\\S*?[\\/=](${id})(?:[^\\w-]|$)`,
				},
				validation: [
					{
						type: 'regex',
						properties: {
							regex: `https?:\\/\\/\\S*?[\\/=]${id}(?:[^\\w-]\\S*)?`,
							errorMessage: `Not the address of a ${thing} in Costnative`,
						},
					},
				],
			},
			{
				displayName: 'By ID',
				name: 'id',
				type: 'string',
				placeholder: `e.g. ${prefix}…`,
				validation: [
					{
						type: 'regex',
						properties: { regex: id, errorMessage: `Not the ID of a ${thing}, which starts with ${prefix}` },
					},
				],
			},
		],
		...more,
	};
};

// A picker for a kind of object the API lists by workspace, behind the workspace whose objects it
// lists. The request itself names no workspace, so the field shows only while the list is used. The
// slash makes its condition a path from the root: without it older n8n releases take it for a field
// they wait for in vain, and cannot open the node.
const pickerFieldsInWorkspace = (
	picker: Picker,
	resource: string,
	operation: string[],
): INodeProperties[] => [
	pickerField(workspacePicker, resource, operation, {
		required: false,
		description: `The workspace whose ${picker.displayName.toLowerCase()}s the list below shows`,
		displayOptions: {
			show: { resource: [resource], operation, [`/${picker.name}.mode`]: ['list'] },
		},
	}),
	pickerField(picker, resource, operation, {
		typeOptions: { loadOptionsDependsOn: ['workspaceId.value'] },
	}),
];

const simplifyField = (resource: string, operation: string[]): INodeProperties => ({
	displayName: 'Simplify',
	name: 'simplify',
	type: 'boolean',
	default: true,
	description: 'Whether to return a simplified version of the response instead of the raw data',
	displayOptions: show(resource, operation),
});

const pagingFields = (resource: string, operation: string[]): INodeProperties[] => [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: show(resource, operation),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: [resource], operation, returnAll: [false] } },
	},
];

// The window of a cost read. Only the custom one shows, and sends, the two dates: the API works out
// every other from the day it is asked on.
const dateRangeFields = (resource: string, operation: string[]): INodeProperties[] => [
	{
		displayName: 'Date Range',
		name: 'dateRange',
		type: 'options',
		options: [
			{ name: 'Custom', value: 'custom', description: 'From Start Date to End Date' },
			{ name: 'Last 12 Complete Months', value: 'last12CompleteMonths' },
			{ name: 'Last 12 Complete Weeks', value: 'last12CompleteWeeks' },
			{ name: 'Last 12 Months', value: 'last12Months' },
			{ name: 'Last 12 Weeks', value: 'last12Weeks' },
			{ name: 'Last 14 Days', value: 'last14Days' },
			{ name: 'Last 24 Complete Months', value: 'last24CompleteMonths' },
			{ name: 'Last 24 Months', value: 'last24Months' },
			{ name: 'Last 3 Complete Months', value: 'last3CompleteMonths' },
			{ name: 'Last 3 Days', value: 'last3Days' },
			{ name: 'Last 3 Months', value: 'last3Months' },
			{ name: 'Last 30 Days', value: 'last30Days' },
			{ name: 'Last 36 Complete Months', value: 'last36CompleteMonths' },
			{ name: 'Last 36 Months', value: 'last36Months' },
			{ name: 'Last 4 Complete Weeks', value: 'last4CompleteWeeks' },
			{ name: 'Last 4 Weeks', value: 'last4Weeks' },
			{ name: 'Last 6 Complete Months', value: 'last6CompleteMonths' },
			{ name: 'Last 6 Months', value: 'last6Months' },
			{ name: 'Last 7 Days', value: 'last7Days' },
			{ name: 'Last 90 Days', value: 'last90Days' },
			{ name: 'Last Month', value: 'lastMonth' },
			{ name: 'Last Quarter', value: 'lastQuarter' },
			{ name: 'Last Week', value: 'lastWeek' },
			{ name: 'Last Year', value: 'lastYear' },
			{ name: 'This Month', value: 'thisMonth' },
			{ name: 'This Quarter', value: 'thisQuarter' },
			{ name: 'This Week', value: 'thisWeek' },
			{ name: 'This Year', value: 'thisYear' },
			{ name: 'Through Month End', value: 'throughMonthEnd' },
			{ name: 'Through Next 3 Months', value: 'throughNext3Months' },
			{ name: 'Through Next 6 Months', value: 'throughNext6Months' },
			{ name: 'Through Next Month', value: 'throughNextMonth' },
			{ name: 'Through Quarter End', value: 'throughQuarterEnd' },
			{ name: 'Through Year End', value: 'throughYearEnd' },
			{ name: 'Year to Date', value: 'yearToDate' },
		],
		default: 'last30Days',
		description:
			"The days to read. A named range ends on the day the workspace's time zone shows, or UTC's when no workspace is named.",
		displayOptions: show(resource, operation),
	},
	{
		displayName: 'Start Date',
		name: 'startDate',
		type: 'dateTime',
		required: true,
		default: '',
		description: 'The first day to include, read as a calendar date',
		displayOptions: { show: { resource: [resource], operation, dateRange: ['custom'] } },
	},
	{
		displayName: 'End Date',
		name: 'endDate',
		type: 'dateTime',
		required: true,
		default: '',
		description: 'The last day to include, read as a calendar date',
		displayOptions: { show: { resource: [resource], operation, dateRange: ['custom'] } },
	},
];

const connectionIds: INodeProperties = {
	displayName: 'Connection IDs',
	name: 'connectionIds',
	type: 'string',
	default: '',
	placeholder: 'prv_…,prv_…',
	description: 'Comma-separated connection IDs to restrict the costs to',
};

const costBasis: INodeProperties = {
	displayName: 'Cost Basis',
	name: 'costBasis',
	type: 'options',
	options: [
		{ name: 'Billed', value: 'billed', description: 'What the provider invoices' },
		{
			name: 'Contracted',
			value: 'contracted',
			description: 'At negotiated prices, before commitments',
		},
		{
			name: 'Effective',
			value: 'effective',
			description: 'With upfront commitments spread over the period they cover',
		},
		{ name: 'List', value: 'list', description: 'At public list prices' },
	],
	default: 'effective',
	description:
		"Which cost the amounts count. When left out, the cost the workspace's reports default to, or effective cost when no workspace is named.",
};

const costFilter: INodeProperties = {
	displayName: 'Filter',
	name: 'filter',
	type: 'string',
	default: '',
	description: 'A Costnative cost filter expression, as the cost reports use',
};

const includeSwitches: INodeProperties[] = [
	{
		displayName: 'Include Credits',
		name: 'includeCredits',
		type: 'boolean',
		default: false,
		description:
			"Whether to include credits. When left out, as the workspace's reports default to, or no when no workspace is named.",
	},
	{
		displayName: 'Include Estimates',
		name: 'includeEstimates',
		type: 'boolean',
		default: false,
		description:
			'Whether to add, apart from the billed cost, the estimated cost of days a monthly billed connection has no bill for yet',
	},
	{
		displayName: 'Include Refunds',
		name: 'includeRefunds',
		type: 'boolean',
		default: false,
		description:
			"Whether to include refunds. When left out, as the workspace's reports default to, or no when no workspace is named.",
	},
	{
		displayName: 'Include Tax',
		name: 'includeTax',
		type: 'boolean',
		default: true,
		description:
			"Whether to include tax. When left out, as the workspace's reports default to, or yes when no workspace is named.",
	},
];

const costWorkspaceId: INodeProperties = {
	displayName: 'Workspace ID',
	name: 'workspaceId',
	type: 'string',
	default: '',
	placeholder: 'wsp_…',
	description:
		'Restrict the costs to one workspace. A workspace token reads its own workspace only.',
};

export const resourceField: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Anomaly', value: 'anomaly' },
		{ name: 'Budget', value: 'budget' },
		{ name: 'Connection', value: 'connection' },
		{ name: 'Cost', value: 'cost' },
		{ name: 'Cost Alert', value: 'costAlert' },
		{ name: 'Cost Report', value: 'costReport' },
		{ name: 'Workspace', value: 'workspace' },
	],
	default: 'cost',
};

const operationField = (
	resource: string,
	options: Array<{ name: string; value: string; action: string; description: string }>,
	defaultValue: string,
): INodeProperties => ({
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [resource] } },
	options,
	default: defaultValue,
});

const anomalyProperties: INodeProperties[] = [
	operationField(
		'anomaly',
		[
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many anomalies',
				description: 'List the cost anomalies Costnative detected',
			},
		],
		'getAll',
	),
	...pagingFields('anomaly', ['getAll']),
	simplifyField('anomaly', ['getAll']),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('anomaly', ['getAll']),
		options: [
			{
				displayName: 'Connection IDs',
				name: 'connectionIds',
				type: 'string',
				default: '',
				placeholder: 'prv_…,prv_…',
				description: 'Comma-separated connection IDs to list the anomalies of',
			},
			{
				displayName: 'End Date',
				name: 'endDate',
				type: 'dateTime',
				default: '',
				description: 'The last day to include, read as a calendar date',
			},
			{
				displayName: 'Severities',
				name: 'severities',
				type: 'multiOptions',
				options: [
					{ name: 'Critical', value: 'critical' },
					{ name: 'High', value: 'high' },
					{ name: 'Low', value: 'low' },
					{ name: 'Medium', value: 'medium' },
				],
				default: [],
				description: 'The severities to list. Leave it empty for every severity.',
			},
			{
				displayName: 'Start Date',
				name: 'startDate',
				type: 'dateTime',
				default: '',
				description: 'The first day to include, read as a calendar date',
			},
			{
				displayName: 'Statuses',
				name: 'statuses',
				type: 'multiOptions',
				options: [
					{ name: 'Acknowledged', value: 'acknowledged' },
					{ name: 'Archived', value: 'archived' },
					{ name: 'Ignored', value: 'ignored' },
					{ name: 'Open', value: 'open' },
				],
				default: [],
				description:
					'The statuses to list. Open is an anomaly nobody has answered yet. Leave it empty for every status.',
			},
			{
				displayName: 'Workspace ID',
				name: 'workspaceId',
				type: 'string',
				default: '',
				placeholder: 'wsp_…',
			},
		],
	},
];

const budgetProperties: INodeProperties[] = [
	operationField(
		'budget',
		[
			{ name: 'Get', value: 'get', action: 'Get a budget', description: 'Get one budget' },
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many budgets',
				description: 'List budgets',
			},
		],
		'getAll',
	),
	pickerField(budgetPicker, 'budget', ['get']),
	...pagingFields('budget', ['getAll']),
	simplifyField('budget', ['get', 'getAll']),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('budget', ['getAll']),
		options: [
			{
				displayName: 'Workspace ID',
				name: 'workspaceId',
				type: 'string',
				default: '',
				placeholder: 'wsp_…',
			},
		],
	},
];

const connectionProperties: INodeProperties[] = [
	operationField(
		'connection',
		[
			{
				name: 'Get',
				value: 'get',
				action: 'Get a connection',
				description: 'Get one provider connection',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many connections',
				description: 'List provider connections',
			},
		],
		'getAll',
	),
	pickerField(connectionPicker, 'connection', ['get']),
	...pagingFields('connection', ['getAll']),
	simplifyField('connection', ['get', 'getAll']),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('connection', ['getAll']),
		options: [
			{
				displayName: 'Categories',
				name: 'categories',
				type: 'multiOptions',
				options: [
					{ name: 'Cloud', value: 'cloud' },
					{ name: 'Custom', value: 'custom' },
					{ name: 'Platform', value: 'platform' },
					{ name: 'SaaS', value: 'saas' },
				],
				default: [],
				description: 'The kinds of provider to list. Leave it empty for every kind.',
			},
		],
	},
];

const costProperties: INodeProperties[] = [
	operationField(
		'cost',
		[
			{
				name: 'Get Summary',
				value: 'getSummary',
				action: 'Get a cost summary',
				description: 'Read the total, the change and the top services over a date range',
			},
			{
				name: 'Query',
				value: 'query',
				action: 'Query costs',
				description: 'Read cost rows grouped by up to four dimensions',
			},
		],
		'query',
	),
	...dateRangeFields('cost', ['getSummary', 'query']),
	...pagingFields('cost', ['query']),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('cost', ['query']),
		options: [
			connectionIds,
			costBasis,
			{
				displayName: 'Count Of',
				name: 'countOf',
				type: 'string',
				default: '',
				placeholder: 'subAccount',
				description:
					'With Measure set to Count, the dimension whose distinct values each row counts instead of resources, written as in Group By',
			},
			costFilter,
			{
				displayName: 'Granularity',
				name: 'granularity',
				type: 'options',
				options: [
					{ name: 'Cumulative', value: 'cumulative' },
					{ name: 'Day', value: 'day' },
					{
						name: 'Hour',
						value: 'hour',
						description: 'UTC hours, from the connections that collect hourly cost, over at most 31 days',
					},
					{ name: 'Month', value: 'month' },
					{ name: 'Quarter', value: 'quarter' },
					{ name: 'Week', value: 'week' },
				],
				default: 'day',
			},
			{
				displayName: 'Group By',
				name: 'groupBy',
				type: 'string',
				default: '',
				placeholder: 'serviceName,tag:team',
				description: 'Up to four comma-separated dimensions, in order',
			},
			...includeSwitches,
			{
				displayName: 'Measure',
				name: 'measure',
				type: 'options',
				options: [
					{ name: 'Cost', value: 'cost' },
					{ name: 'Count', value: 'count' },
					{
						name: 'Normalized Usage',
						value: 'normalizedUsage',
						description: 'AWS EC2 and RDS instance hours weighted by their size',
					},
					{ name: 'Usage', value: 'usage' },
				],
				default: 'cost',
			},
			costWorkspaceId,
		],
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('cost', ['getSummary']),
		options: [connectionIds, costBasis, costFilter, ...includeSwitches, costWorkspaceId],
	},
];

const costAlertProperties: INodeProperties[] = [
	operationField(
		'costAlert',
		[
			{
				name: 'Get',
				value: 'get',
				action: 'Get a cost alert',
				description: 'Get one cost alert',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many cost alerts',
				description: 'List the cost alerts of a workspace',
			},
			{
				name: 'List Firings',
				value: 'listFirings',
				action: 'List cost alert firings',
				description: 'List the times a cost alert fired',
			},
		],
		'getAll',
	),
	pickerField(workspacePicker, 'costAlert', ['getAll'], {
		description: 'The workspace the cost alerts belong to',
	}),
	...pickerFieldsInWorkspace(costAlertPicker, 'costAlert', ['get', 'listFirings']),
	...pagingFields('costAlert', ['getAll', 'listFirings']),
	simplifyField('costAlert', ['get', 'getAll', 'listFirings']),
];

const costReportProperties: INodeProperties[] = [
	operationField(
		'costReport',
		[
			{
				name: 'Get',
				value: 'get',
				action: 'Get a cost report',
				description: 'Get one cost report',
			},
			{
				name: 'Get Data',
				value: 'getData',
				action: 'Get cost report data',
				description: 'Read the summary, series and breakdown a cost report shows',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many cost reports',
				description: 'List the cost reports of a workspace',
			},
		],
		'getAll',
	),
	pickerField(workspacePicker, 'costReport', ['getAll'], {
		description: 'The workspace the cost reports belong to',
	}),
	...pickerFieldsInWorkspace(costReportPicker, 'costReport', ['get', 'getData']),
	...pagingFields('costReport', ['getAll']),
	simplifyField('costReport', ['get', 'getAll']),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('costReport', ['getAll']),
		options: [
			{
				displayName: 'Folder ID',
				name: 'folderId',
				type: 'string',
				default: '',
			},
		],
	},
];

const workspaceProperties: INodeProperties[] = [
	operationField(
		'workspace',
		[
			{
				name: 'Get',
				value: 'get',
				action: 'Get a workspace',
				description: 'Get one workspace',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many workspaces',
				description: 'List the workspaces the token can read',
			},
		],
		'getAll',
	),
	pickerField(workspacePicker, 'workspace', ['get']),
	...pagingFields('workspace', ['getAll']),
	simplifyField('workspace', ['get', 'getAll']),
];

export const costnativeProperties: INodeProperties[] = [
	resourceField,
	...anomalyProperties,
	...budgetProperties,
	...connectionProperties,
	...costProperties,
	...costAlertProperties,
	...costReportProperties,
	...workspaceProperties,
];
