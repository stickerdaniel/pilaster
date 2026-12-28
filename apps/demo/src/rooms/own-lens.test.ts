import * as Domain from '@alchemy.run/domain';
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

class SealShelf extends Domain.Command('SealShelf', {
	middleware: [MayChangeRooms],
	input: { id: Schema.String }
}) {}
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
	cancel: () => Effect.void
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
			yield* session.click(HtmlLocator.role('checkbox', { name: 'Select this page' }));
			yield* session.answered;
			yield* session.expect(Locator.text('2 shelves selected')).toExist();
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
