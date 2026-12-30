import type { IDataObject, ILoadOptionsFunctions, INodeListSearchResult } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { costnativeApiRequest, LIST_PAGE_SIZE, listPage, queryFromLink } from '../shared/transport';

/** One page of a picker: what the listing holds, by name, and the next page's link as its token. */
async function searchPage(
	this: ILoadOptionsFunctions,
	path: string,
	qs: IDataObject,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const search = filter?.trim() ?? '';
	// The link carries the search and the workspace of the page before it.
	const query = paginationToken
		? queryFromLink(paginationToken)
		: { ...qs, ...(search === '' ? {} : { search }), limit: LIST_PAGE_SIZE };
	const { data, next } = listPage(await costnativeApiRequest.call(this, 'GET', path, query));
	return {
		results: data.map(({ id, name }) => ({ name: String(name), value: String(id) })),
		...(next === undefined ? {} : { paginationToken: next }),
	};
}

// The API lists cost alerts and cost reports of one workspace only.
function chosenWorkspace(this: ILoadOptionsFunctions): IDataObject {
	const workspaceId = String(
		this.getNodeParameter('workspaceId', '', { extractValue: true }),
	).trim();
	if (workspaceId === '') {
		throw new NodeOperationError(this.getNode(), 'Choose a workspace first');
	}
	return { workspaceId };
}

export async function searchBudgets(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	return await searchPage.call(this, '/v1/budgets', {}, filter, paginationToken);
}

export async function searchConnections(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	return await searchPage.call(this, '/v1/connections', {}, filter, paginationToken);
}

export async function searchCostAlerts(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const workspace = chosenWorkspace.call(this);
	return await searchPage.call(this, '/v1/cost-alerts', workspace, filter, paginationToken);
}

export async function searchCostReports(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const workspace = chosenWorkspace.call(this);
	return await searchPage.call(this, '/v1/cost-reports', workspace, filter, paginationToken);
}

export async function searchWorkspaces(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	return await searchPage.call(this, '/v1/workspaces', {}, filter, paginationToken);
}
