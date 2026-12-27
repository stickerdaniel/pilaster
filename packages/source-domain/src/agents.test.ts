import { toToolkit } from '@alchemy.run/domain/Ai';
import { expect, test } from 'vitest';
import { WorkshopApi } from './testing/workshop.ts';

test('an agent reads what the calls of a resource do', () => {
	const { tools } = toToolkit(WorkshopApi, {
		expose: ['CreateTool', 'UpdateTool', 'ToolPage', 'ToolDetails', 'CrateCount']
	}).toolkit;
	expect(Object.values(tools).map(({ description }) => description)).toEqual([
		'Create a tool. Give it an id that is not in use, such as a new UUID.',
		'Change a tool. Send only the fields that change, and the revision that you read last.',
		'Ask the ToolPage query. The tools that match the search and the filters, a page at a time. The search reads name, shelfId, supplier. Send null as after for the first page, and next of a page for the one behind it.',
		'Ask the ToolDetails query. One tool with its history, or null if there is none with this id.',
		'Ask the CrateCount query. The number of crates that match the search and the filters.'
	]);
});
