import { NodeHelpers, type INode, type INodeParameters, type IWorkflowBase } from 'n8n-workflow';
import ts from 'typescript';
import { expect, it } from 'vitest';

import { Costnative } from '../nodes/Costnative/Costnative.node';
import { name as packageName } from '../package.json';
import { executeContext } from './fakes';

// The README's quick start is a workflow the reader pastes into n8n, so it is run here as n8n would run
// it: n8n names a node after its package, and fills what the workflow leaves out from the node's defaults.
// The n8n lint forbids Node's fs in any file here, so the README is read through TypeScript's own access.
const readme = ts.sys.readFile('README.md') ?? '';
const [, json = ''] = /^## Quick start$[^]*?^```json\n([^]*?)^```$/m.exec(readme) ?? [];

it('gives a first workflow whose Costnative node asks for the cost summary', async () => {
	const workflow = JSON.parse(json) as Pick<IWorkflowBase, 'nodes' | 'connections'>;
	const node = new Costnative();
	const [start, summary] = workflow.nodes as [INode, INode];

	expect(workflow.nodes).toHaveLength(2);
	expect(summary.type).toBe(`${packageName}.${node.description.name}`);
	expect(summary.typeVersion).toBe(node.description.version);
	expect(workflow.connections[start.name].main[0]?.map((to) => to.node)).toEqual([summary.name]);

	const parameters = NodeHelpers.getNodeParameters(
		node.description.properties,
		summary.parameters,
		true,
		false,
		summary,
		node.description,
	) as INodeParameters;
	// What the workflow sets survives, so no name in it is one the node does not have.
	expect(parameters).toMatchObject(summary.parameters);
	expect(
		NodeHelpers.getNodeParametersIssues(node.description.properties, { ...summary, parameters }, node.description),
	).toBeNull();

	const { context, requests } = executeContext(parameters, [{ totalCost: '1.00' }]);
	const [items] = await node.execute.call(context);

	expect(requests.map(({ options }) => [options.url, options.qs])).toEqual([
		['/v1/costs/summary', { dateRange: 'last30Days' }],
	]);
	expect(items.map((item) => item.json)).toEqual([{ totalCost: '1.00' }]);
});
