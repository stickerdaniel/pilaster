import * as Domain from '@alchemy.run/domain';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { PanelSource } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayChangeRooms, MayListBookings, MayOpenRooms } from '../acting.ts';
import { personWith } from '../ChoosePerson.ts';
import { button, visit } from '../testing/app.ts';
import { readsWith, sourceOf } from '../testing/street.ts';

const Shelf = Schema.Struct({ id: Schema.String, name: Schema.String });
const Loan = Schema.Struct({
	id: Schema.String,
	shelfId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => Shelf))),
	reader: Schema.String
});

const seals = { middleware: [MayChangeRooms], input: { id: Schema.String } } as const;
class SealShelf extends Domain.Command('SealShelf', seals) {}
const seal = {
	command: SealShelf,
	right: MayChangeRooms,
	on: Shelf,
	title: 'Seal',
	given: { id: 'id' }
} as const;
class Seal extends Admin.Action('Seal', seal) {}
class SealMany extends Admin.Action('SealMany', { ...seal, many: true }) {}

const { record, choices, ...reads } = readsWith(MayOpenRooms);
const lens = {
	schema: Loan,
	reads,
	record: { of: Shelf, by: 'shelfId' },
	list: ['reader'],
	sort: { by: 'reader' }
} as const;
class Lent extends Admin.Lens('Lent', lens) {}
const shelfOptions = {
	noun: { one: 'shelf', other: 'shelves' },
	schema: Shelf,
	right: MayOpenRooms,
	reads: { ...reads, record, choices },
	title: 'name',
	lenses: [Lent]
} as const;
class Shelves extends Admin.Resource('Shelves', { ...shelfOptions, actions: [Seal] }) {}
class ManyShelves extends Admin.Resource('Shelves', { ...shelfOptions, actions: [SealMany] }) {}
const serves = { commands: [SealShelf] };
const servesMany = {
	commands: [
		SealShelf,
		{ ...SealShelf, tag: 'SealShelfOnMany' as const, servesPanel: true as const }
	]
};
class ShelfAdmin extends Admin.Panel('ShelfAdmin', { serves, resources: [Shelves] }) {}
class ManyAdmin extends Admin.Panel('ManyAdmin', {
	serves: servesMany,
	resources: [ManyShelves]
}) {}

const loans: ReadonlyArray<{
	readonly record: {
		readonly id: string;
		readonly shelfId: string | null;
		readonly reader: string;
	};
	readonly labels: Readonly<Record<string, string>>;
}> = [
	{ record: { id: 'l-1', shelfId: 'oak', reader: 'Ada' }, labels: { shelfId: 'Oak' } },
	{ record: { id: 'l-2', shelfId: null, reader: 'Bo' }, labels: {} },
	{ record: { id: 'l-3', shelfId: 'gone', reader: 'Cy' }, labels: { shelfId: 'Gone' } }
];
const shelves = sourceOf('Shelves', [{ id: 'oak', name: 'Oak' }], [], {
	Seal: { _tag: 'Open' as const }
});
const sources = Layer.merge(
	Layer.succeed(queriesOf(Shelves).Source, {
		...shelves,
		run: () => Effect.succeed({ reply: undefined, response: { kind: 'nothing', refers: [] } })
	} as never),
	Layer.succeed(Lent.Source, {
		list: () =>
			Effect.succeed({
				entries: loans.map((row) => ({ ...row, available: {} })),
				previous: null,
				before: null,
				next: null
			}),
		total: () => Effect.succeed(loans.length),
		lastPage: () => Effect.succeed(null)
	})
);
const setup = {
	title: 'Shelves',
	fieldTypes,
	sources,
	person: personWith,
	holds,
	account: ({ name }: { readonly name: string }) => ({ name, detail: '' })
};
const views = pagesOf(ShelfAdmin, setup);
const runs = {
	start: () => Effect.void,
	answer: () => Effect.never,
	cancel: () => Effect.void,
	result: () => Effect.succeed(null)
};
const pulse = () => Effect.succeed({ runs: [], desk: null });
const viewsOfMany = pagesOf(ManyAdmin, {
	...setup,
	sources: Layer.merge(sources, Layer.succeed(PanelSource, { runs, pulse }))
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const openWith = Effect.fn(function* (shown: typeof views) {
	const session = yield* visit('', { url: '/lent', views: shown });
	yield* session.answered;
	return session;
});
const open = openWith(views);
const inRow = (reader: string, target: Locator.Locator) =>
	Locator.make(`${target.description} in the row of ${reader}`, (root) =>
		Locator.all(root, Locator.inside(Locator.tag('tbody'), Locator.tag('tr')))
			.filter((row) => Locator.textOf(row).includes(reader))
			.flatMap((row) => Locator.all(row, target))
	);
const items = HtmlLocator.role('menuitem');

test('a row opens the record that it names, and a row without one has no link and no menu', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open;
			const headers = session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf);
			expect(headers.slice(0, 2)).toEqual(['Shelf', 'Reader']);
			const link = HtmlLocator.role('link');
			yield* session.expect(inRow('Ada', link)).toHaveAttribute('href', '/shelves/oak');
			yield* session.expect(inRow('Ada', button('Actions for Oak'))).toExist();
			yield* session.expect(inRow('Bo', link)).toBeAbsent();
			yield* session.expect(inRow('Bo', HtmlLocator.role('button'))).toBeAbsent();
			expect(session.rows()).toHaveLength(3);
		})
	));

test('a row without a record has no box, and its neighbours have one', () =>
	run(
		Effect.gen(function* () {
			const session = yield* openWith(viewsOfMany);
			const box = HtmlLocator.role('checkbox');
			yield* session.expect(inRow('Ada', box)).toExist();
			yield* session.expect(inRow('Cy', box)).toExist();
			yield* session.expect(inRow('Bo', box)).toBeAbsent();
			yield* session.click(HtmlLocator.role('checkbox', { name: 'Select all rows' }));
			yield* session.answered;
			yield* session.expect(Locator.text('3 of 3 lent selected')).toExist();
		})
	));

test('a record of a resource by hand has its actions in the menu of a row, and the list no boxes', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open;
			yield* session.expect(HtmlLocator.role('checkbox')).toBeAbsent();
			yield* session.click(button('Actions for Oak'));
			yield* session.answered;
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Seal' }));
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('dialog', { name: 'Seal Oak' })).toExist();
		})
	));

test('the menu of a record that is out of sight says so, and offers nothing', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open;
			yield* session.click(button('Actions for Gone'));
			yield* session.answered;
			expect(session.root.all(items).map(Locator.textOf)).toEqual([
				'This shelf is no longer available to you.'
			]);
			yield* session.expect(items).toHaveAttribute('aria-disabled', 'true');
		})
	));

const Box = Schema.Struct({ id: Schema.String, name: Schema.String, archived: Schema.Boolean });
const toBox = Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => Box)));
const Move = Schema.Struct({ id: Schema.String, boxId: toBox, nextId: toBox });
class MarkBox extends Domain.Command('MarkBox', seals) {}
class StoreBox extends Domain.Command('StoreBox', seals) {}
class FetchBox extends Domain.Command('FetchBox', seals) {}
const onBox = { right: MayChangeRooms, on: Box, given: { id: 'id' } } as const;
class Mark extends Admin.Action('Mark', {
	...onBox,
	command: MarkBox,
	title: 'Mark',
	ask: false
}) {}
class Archive extends Admin.Action('Archive', {
	...onBox,
	command: StoreBox,
	title: 'Archive',
	many: true,
	archives: true,
	when: { archived: [false] }
}) {}
class Restore extends Admin.Action('Restore', {
	...onBox,
	command: FetchBox,
	title: 'Restore',
	many: true,
	restores: true
}) {}
class Moves extends Admin.Lens('Moves', {
	schema: Move,
	reads,
	record: { of: Box, by: 'boxId' },
	list: ['nextId'],
	sort: { by: 'id' },
	filters: ['nextId']
}) {}
class Boxes extends Admin.Resource('Boxes', {
	noun: { one: 'box', other: 'boxes' },
	schema: Box,
	right: MayOpenRooms,
	reads: { ...reads, record, choices },
	title: 'name',
	lenses: [Moves],
	actions: [Mark, Archive, Restore]
}) {}
const onMany = <const Tag extends string>(tag: Tag) => ({
	...MarkBox,
	tag,
	servesPanel: true as const
});
class BoxAdmin extends Admin.Panel('BoxAdmin', {
	serves: {
		commands: [MarkBox, StoreBox, FetchBox, onMany('StoreBoxOnMany'), onMany('FetchBoxOnMany')]
	},
	resources: [Boxes]
}) {}
const boxes = ['oak', 'elm'].map((id) => ({ id, name: `Box ${id}`, archived: true }));
const moveOf = (id: string, boxId: string, nextId?: string) => ({
	record: { id, boxId, ...(nextId !== undefined && { nextId }) },
	labels: { boxId: `Box ${boxId}` } as Readonly<Record<string, string>>,
	available: {}
});

const openMoves = Effect.fn(function* (
	moves: () => ReadonlyArray<ReturnType<typeof moveOf>>,
	{
		url = '/moves',
		elm = Effect.void,
		mark = Effect.void
	}: { url?: string; elm?: Effect.Effect<void>; mark?: Effect.Effect<void> } = {}
) {
	const marked: unknown[] = [];
	const source = sourceOf('Boxes', boxes, [], {
		Mark: { _tag: 'Open' as const },
		Archive: { _tag: 'Open' as const },
		Restore: { _tag: 'Open' as const }
	});
	const session = yield* visit('', {
		url,
		views: pagesOf(BoxAdmin, {
			...setup,
			sources: Layer.mergeAll(
				Layer.succeed(PanelSource, { runs, pulse }),
				Layer.succeed(queriesOf(Boxes).Source, {
					...source,
					get: (id: string) => Effect.andThen(id === 'elm' ? elm : Effect.void, source.get(id)),
					run: (_: unknown, input: unknown) =>
						Effect.andThen(
							mark,
							Effect.sync(() => {
								marked.push(input);
								return { reply: undefined, response: { kind: 'nothing', refers: [] } };
							})
						)
				} as never),
				Layer.succeed(Moves.Source, {
					list: () => Effect.sync(() => ({ entries: moves(), previous: null, next: null })),
					total: () => Effect.sync(() => moves().length),
					lastPage: () => Effect.succeed(null)
				})
			)
		})
	});
	yield* session.progressed;
	return { session, marked };
});

test('an action without a question waits for the record that a row names now', () =>
	run(
		Effect.gen(function* () {
			const arrives = yield* Deferred.make<void>();
			let boxId = 'oak';
			const { session, marked } = yield* openMoves(() => [moveOf('m-1', boxId)], {
				elm: Deferred.await(arrives)
			});
			const mark = HtmlLocator.role('menuitem', { name: 'Mark' });
			yield* session.click(button('Actions for Box oak'));
			yield* session.progressed;
			yield* session.expect(mark).toHaveAttribute('aria-disabled', false);
			yield* session.click(button('Actions for Box oak'));
			yield* session.progressed;
			boxId = 'elm';
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* session.click(button('Actions for Box elm'));
			yield* session.progressed;
			yield* session.expect(mark).toHaveAttribute('aria-disabled', 'true');
			yield* Deferred.succeed(arrives, undefined);
			yield* session.answered;
			yield* session.click(mark);
			yield* session.answered;
			expect(marked).toEqual([{ id: 'elm' }]);
		})
	));

test('an open menu keeps its row, and its action runs on the record that the row names there', () =>
	run(
		Effect.gen(function* () {
			let boxId = 'oak';
			const { session, marked } = yield* openMoves(() => [moveOf('m-1', boxId)]);
			yield* session.click(button('Actions for Box oak'));
			yield* session.answered;
			boxId = 'elm';
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.answered;
			yield* session.expect(button('Actions for Box oak')).toHaveAttribute('aria-expanded', 'true');
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Mark' }));
			yield* session.answered;
			expect(marked).toEqual([{ id: 'oak' }]);
			yield* session.wait('1 second');
			yield* session.answered;
			yield* session
				.expect(button('Actions for Box elm'))
				.toHaveAttribute('aria-expanded', 'false');
		})
	));

test('an open menu closes when a change of the person themselves gives its row another record', () =>
	run(
		Effect.gen(function* () {
			const saved = yield* Deferred.make<void>();
			let moves = [moveOf('m-1', 'oak'), moveOf('m-2', 'elm')];
			const { session, marked } = yield* openMoves(() => moves, { mark: Deferred.await(saved) });
			yield* session.click(button('Actions for Box elm'));
			yield* session.answered;
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Mark' }));
			yield* session.progressed;
			yield* session.click(button('Actions for Box oak'));
			yield* session.progressed;
			yield* session.expect(button('Actions for Box oak')).toHaveAttribute('aria-expanded', 'true');
			moves = [moveOf('m-1', 'elm')];
			yield* Deferred.succeed(saved, undefined);
			yield* session.answered;
			yield* session.wait('1 second');
			yield* session.answered;
			yield* session.expect(button('Actions for Box oak')).toBeAbsent();
			yield* session
				.expect(button('Actions for Box elm'))
				.toHaveAttribute('aria-expanded', 'false');
			expect(marked).toEqual([{ id: 'elm' }]);
		})
	));

test('ticked rows offer each action on many records, also the way back from the archive', () =>
	run(
		Effect.gen(function* () {
			const moves = [moveOf('m-1', 'oak'), moveOf('m-2', 'elm'), moveOf('m-3', 'oak')];
			const { session } = yield* openMoves(() => moves);
			yield* session.click(HtmlLocator.role('checkbox', { name: 'Select all rows' }));
			yield* session.answered;
			yield* session.expect(Locator.text('3 of 3 moves selected')).toExist();
			yield* session.click(button('Actions for 3 selected moves'));
			yield* session.answered;
			expect(session.root.all(items).map(Locator.textOf)).toEqual([
				'Archive boxes',
				'Restore boxes'
			]);
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Restore boxes' }));
			yield* session.answered;
			const question = HtmlLocator.role('dialog', { name: 'Restore boxes' });
			yield* session.expect(Locator.inside(question, Locator.text('3 selected moves'))).toExist();
		})
	));

const toElm = '/moves?nextId=elm';

test('a row that leaves out the field of a filter stays in the list', () =>
	run(
		Effect.gen(function* () {
			const moves = [moveOf('m-1', 'oak'), moveOf('m-2', 'oak', 'elm')];
			const { session } = yield* openMoves(() => moves, { url: toElm });
			yield* session.answered;
			expect(session.rows()).toHaveLength(2);
		})
	));

test('a query that ignores its filter fails and names it', () =>
	expect(
		run(
			Effect.flatMap(
				openMoves(() => [moveOf('m-1', 'oak', 'oak')], { url: toElm }),
				({ session }) => session.answered
			)
		)
	).rejects.toThrow('The source of Moves ignores the filter nextId'));

const panelWith = (changed: object, on: object = {}) => {
	const Changed = Admin.Lens('Changed', { ...lens, ...changed } as typeof lens);
	const { list, total, lastPage } = reads;
	const Declared = Admin.Resource('Shelves', {
		schema: Shelf,
		right: MayOpenRooms,
		reads: { list, total, lastPage, record, choices },
		title: 'name',
		actions: [Seal],
		lenses: [Changed],
		...on
	});
	return Admin.Panel('Changed', { serves, resources: [Declared] });
};
const other = Schema.Struct({ id: Schema.String });
const middleware = [MayOpenRooms, MayListBookings];
const [listed, last, one] = [reads.list, reads.lastPage, record].map((query) => ({
	...query,
	middleware
}));

test.each<[string, object, object, string]>([
	[
		'a query without the right of its lens',
		{ right: MayListBookings },
		{},
		'Page does not carry the right Demo/MayListBookings'
	],
	[
		'a count without the right of the resource',
		{ reads: { ...reads, total: { ...reads.total, middleware: [] } } },
		{},
		'Count does not carry the right Demo/MayOpenRooms'
	],
	[
		'a count without the right to the records',
		{ reads: { ...reads, list: listed, lastPage: last } },
		{
			right: { list: MayOpenRooms, record: MayListBookings },
			reads: { list: listed, total: reads.total, record: one }
		},
		'Count does not carry the right Demo/MayListBookings'
	],
	[
		'a record of another resource',
		{ record: { of: other, by: 'shelfId' } },
		{},
		'The lens Changed opens the record that shelfId refers to, and this is none of Shelves. Add the lens to the resource of that record'
	],
	[
		'an action that the resource lacks',
		{ actions: [Seal] },
		{ actions: [] },
		'The lens Changed offers Seal, which is no action of Shelves. Add it to the actions of the resource'
	]
])('the start refuses %s', (_, changed, on, mistake) => {
	expect(() => panelWith(changed, on)).toThrow(mistake);
});

test('a panel names the lens that has no source', async () => {
	const lacking = pagesOf(ShelfAdmin, {
		title: 'Shelves',
		fieldTypes,
		sources: Layer.succeed(queriesOf(Shelves).Source, shelves as never) as typeof sources,
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: '' })
	});
	const failed = await Effect.runPromiseExit(
		Effect.scoped(
			Effect.gen(function* () {
				const session = yield* visit('', { url: '/lent', views: lacking });
				yield* session.answered;
			})
		)
	);
	expect(JSON.stringify(failed)).toContain('Lent/Source');
});
