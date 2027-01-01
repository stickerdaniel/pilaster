import { toToolkit } from '@alchemy.run/domain/Ai';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as Tool from 'effect/ai/Tool';
import { expect, test } from 'vitest';
import { openAccounts } from './testing/accounts.ts';
import { MarketApi } from './testing/market.ts';
import { ReportsApi } from './testing/reports.ts';
import { openWorkshop, WorkshopApi } from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

test('an agent reads what the calls of a resource do', () => {
	const { tools } = toToolkit(WorkshopApi, {
		expose: ['CreateTool', 'UpdateTool', 'RestoreTool', 'ToolPage', 'ToolDetails', 'CrateCount']
	}).toolkit;
	expect(Object.values(tools).map(({ description }) => description)).toEqual([
		'Create a tool. Give it an id that is not in use, such as a new UUID.',
		'Change a tool. Send only the fields that change, and the revision that you read last. The answer names the fields that this command changed, and a list of keys and values once for each changed key.',
		'Bring back a tool from the archive, with each value that it had.',
		'Ask the ToolPage query. The tools that match the search and the filters, a page at a time. The search reads name, shelfId, supplier. Send null as after for the first page, and next of a page for the one behind it. A number skips that many tools, and { before } with before of a page gives the one in front of it.',
		'Ask the ToolDetails query. One tool with its history, or null if there is none with this id. Send the revision of an entry that opens as past, and past of the answer has the values of that day that this person can bring back, and in stays what keeps its value of today.',
		'Ask the CrateCount query. The number of crates that match the search and the filters. except takes the ids of up to 1,000 crates that will not count.'
	]);
});

test('an agent reads the name and the title of each choice', () => {
	const { tools } = toToolkit(MarketApi, { expose: ['ProductPage'] }).toolkit;
	const input = JSON.stringify(Object.values(tools).map((tool) => Tool.getJsonSchema(tool)));
	expect(input).toContain('Price tag. sale: On sale.');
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
		'Stop a run of your own. The records that are done will stay changed.',
		'Change your own pins and saved views. The id is your own id as a person.',
		'Put on sale, for many products in one run. Choose them by their ids, by a search and filters, or by the id of an import of your own that made them. With a search and filters, except takes the ids of up to 1,000 records that will stay as they are. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it for the result.',
		'Archive, for many products in one run. Choose them by their ids, by a search and filters, or by the id of an import of your own that made them. With a search and filters, except takes the ids of up to 1,000 records that will stay as they are. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it for the result.',
		'Ask the PilasterRunAnswer query. Where a run of your own stands: how many runs go first, how many records are done, or how it ended, with each record that was left out and the reason.',
		'Ask the PilasterPulse query. Who you are to the server now, your own runs on many records, your pins and saved views, and the number of your unread notices, which stops at 100. Send null as desk to read the pins and views, or the revision that you read last to get them only when they changed. Send team in the same way for the views that others share with you. Send notices as true to read the notices too. Send waiting as true to read how many records wait for you in each list and lens, which stops at 1000. Leave here out, because only the page of a record sends it.'
	]);
});

test('an agent reads how to start a work and how to get its text or its file', () => {
	const { tools } = toToolkit(ReportsApi, {
		expose: ['StockText', 'StockFile', 'PilasterResult']
	}).toolkit;
	expect(
		Object.values(tools)
			.map(({ description }) => description)
			.toSorted()
	).toEqual([
		'Ask the PilasterResult query. What a run of your own has made: a text, or a file with an address that opens for 15 minutes. It is null while the run is at work or ended with nothing, Erased when a record it read was deleted for good, and closed without the rights to what it read.',
		'Count the stock, in the background. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it until it has ended, then PilasterResult for its text.',
		'Stock file, in the background. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it until it has ended, then PilasterResult for its file.'
	]);
});

test('an agent reads how to bring in a file and how to see the rows that stayed out', () => {
	const { tools } = toToolkit(WorkshopApi, {
		expose: ['PilasterImportCheck', 'ToolImport', 'PilasterImportRows', 'PilasterImportLeft']
	}).toolkit;
	expect(
		Object.values(tools)
			.map(({ description }) => description)
			.toSorted()
	).toEqual([
		'A part of an import of your own, with at most 500 rows. The first part is 0.',
		'Ask the PilasterImportCheck query. What an import would do with up to 500 rows. Nothing will be written.',
		'Ask the PilasterImportLeft query. The rows that stayed out of an import of your own. Send next as after for the page that follows.',
		'Import a file with tools, under a new id that begins with import-. Send its parts with PilasterImportRows, and ask PilasterRunAnswer for the result.'
	]);
});

test('an agent reads that the history names whoever asked for a secret', () =>
	run(
		Effect.gen(function* () {
			const { SafeApi } = yield* openAccounts();
			const { tools } = toToolkit(SafeApi, { expose: ['AccountSecret'] }).toolkit;
			expect(Object.values(tools).map(({ description }) => description)).toEqual([
				'Ask the AccountSecret query. The text of a secret of an account, or null when it is empty. The history will name the person who asked, and the field.'
			]);
		})
	));

test('an agent brings back a record under the same rules as its person', () =>
	run(
		Effect.gen(function* () {
			const { as, context } = yield* openWorkshop();
			const { client } = yield* as('ada');
			yield* client.CreateShelf({ id: 'wall', name: 'Wall', locked: false });
			yield* client.CreateTool({
				id: 'drill',
				name: 'Drill',
				shelfId: 'wall',
				price: 40,
				supplier: 'Hartwell',
				note: 'sharp',
				secret: false
			});
			yield* client.ArchiveTool({ id: 'drill' });
			yield* client.ArchiveShelf({ id: 'wall' });
			const { toolkit, layer } = toToolkit(WorkshopApi, {
				expose: ['RestoreTool'],
				headers: Effect.succeed({ person: 'ada' })
			});
			const restored = Effect.gen(function* () {
				const { handle } = yield* toolkit;
				const answers = yield* handle('WorkshopApi_RestoreTool_send', {
					input: { id: 'drill' }
				} as never);
				return JSON.stringify(yield* Stream.runCollect(answers));
			}).pipe(Effect.provide(layer), Effect.provide(context));
			expect(yield* restored).toContain('ReferenceRefused');
			yield* client.RestoreShelf({ id: 'wall' });
			expect(yield* restored).toContain('commits');
		})
	));
