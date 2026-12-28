import { toToolkit } from '@alchemy.run/domain/Ai';
import { expect, test } from 'vitest';
import { MarketApi } from './testing/market.ts';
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

test('an agent reads how to run an action on many records and what belongs to its person', () => {
	const { tools } = toToolkit(MarketApi, {
		expose: [
			'PutOnSaleOnMany',
			'ArchiveProductOnMany',
			'PilasterRunAnswer',
			'PilasterCancelRun',
			'PilasterArrange',
			'PilasterPulse'
		]
	}).toolkit;
	expect(Object.values(tools).map(({ description }) => description)).toEqual([
		'Stop a run of your own. The records that are done stay changed.',
		'Change your own pins and saved views. The id is your own id as a person.',
		'Put on sale, for many products in one run. Choose them by their ids, or by a search and filters. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it for the result.',
		'Archive, for many products in one run. Choose them by their ids, or by a search and filters. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it for the result.',
		'Ask the PilasterRunAnswer query. Where a run of your own stands: how many runs go first, how many records are done, or how it ended, with each record that was left out and the reason.',
		'Ask the PilasterPulse query. Your own runs on many records, and your pins and saved views. Send null as desk to read them, or the revision that you read last to get them only when they changed.'
	]);
});
