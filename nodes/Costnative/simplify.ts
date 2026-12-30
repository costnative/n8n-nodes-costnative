import type { IDataObject } from 'n8n-workflow';

/** What Simplify keeps of each object: at most ten fields, as n8n asks of a simplified answer. */
export const SIMPLIFIED_FIELDS = {
	anomaly: [
		'id',
		'workspaceId',
		'anomalyDate',
		'serviceName',
		'description',
		'severity',
		'status',
		'expectedCost',
		'actualCost',
		'currency',
	],
	budget: [
		'id',
		'workspaceId',
		'name',
		'status',
		'measure',
		'currentSpend',
		'projectedSpend',
		'usedPercent',
		'amount',
		'currency',
	],
	connection: [
		'id',
		'name',
		'provider',
		'category',
		'accountId',
		'status',
		'lastSyncAt',
		'lastSyncStatus',
		'lastSyncErrorMessage',
		'nextSyncAt',
	],
	costAlert: [
		'id',
		'workspaceId',
		'name',
		'type',
		'status',
		'severity',
		'threshold',
		'currency',
		'isEnabled',
		'lastEvaluatedAt',
	],
	costAlertFiring: [
		'id',
		'firedAt',
		'resolvedAt',
		'type',
		'status',
		'groupValue',
		'actualValue',
		'comparisonValue',
		'currency',
		'unit',
	],
	costReport: [
		'id',
		'workspaceId',
		'name',
		'folderId',
		'dateRange',
		'groupBy',
		'granularity',
		'chartType',
		'createdAt',
		'updatedAt',
	],
	workspace: [
		'id',
		'name',
		'currency',
		'timeZone',
		'connectionCount',
		'isCollectionEnabled',
		'defaultDashboardId',
		'createdAt',
		'updatedAt',
	],
} as const;

export type SimplifiedObject = keyof typeof SIMPLIFIED_FIELDS;

export function simplify(json: IDataObject, object: SimplifiedObject): IDataObject {
	return Object.fromEntries(
		SIMPLIFIED_FIELDS[object].filter((field) => field in json).map((field) => [field, json[field]]),
	);
}
