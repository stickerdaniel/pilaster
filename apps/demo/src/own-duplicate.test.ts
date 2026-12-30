import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayOpenRooms } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { button, surface, visit } from './testing/app.ts';
import { input } from './testing/forms.ts';
import { readsWith, sourceOf } from './testing/street.ts';

const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });
const at = (hour: number) => new Date(2027, 0, 6, hour).getTime();

const Label = Schema.Struct({ id: Schema.String, name: Schema.String, start: time, end: time });
const Shelf = Schema.Struct({ id: Schema.String, name: Schema.String });

class PrintLabel extends Domain.Command('PrintLabel', {
	middleware: [MayOpenRooms],
	input: { id: Schema.String }
}) {}
class AddShelf extends Domain.Command('AddShelf', {
	middleware: [MayOpenRooms],
	input: { id: Schema.String, name: Schema.String }
}) {}

const onLabel = {
	command: PrintLabel,
	right: MayOpenRooms,
	on: Label,
	given: { id: 'id' },
	ask: false
} as const;
class Duplicate extends Admin.Action('Duplicate', { ...onLabel, title: 'Print twice' }) {}
class Print extends Admin.Action('Print', { ...onLabel, title: 'Print once' }) {}

const shared = { right: MayOpenRooms, reads: readsWith(MayOpenRooms), title: 'name' } as const;
const labels = { ...shared, schema: Label, calendar: { start: 'start', end: 'end' } } as const;
class Labels extends Admin.Resource('Labels', { ...labels, actions: [Duplicate, Print] }) {}
class Tags extends Admin.Resource('Tags', { ...labels, actions: [Duplicate] }) {}
class Prints extends Admin.Resource('Prints', { ...labels, actions: [Print] }) {}
class Shelves extends Admin.Resource('Shelves', {
	...shared,
	schema: Shelf,
	create: Admin.Action('Create', { command: AddShelf, right: MayOpenRooms, title: 'Create shelf' }),
	copies: true
}) {}
class LabelAdmin extends Admin.Panel('LabelAdmin', {
	serves: { commands: [PrintLabel, AddShelf] },
	resources: [Labels, Tags, Prints, Shelves]
}) {}

interface Asked {
	readonly filters: {
		readonly start?: readonly [{ readonly to: number }];
		readonly end?: readonly [{ readonly from: number }];
	};
}
const Open = { _tag: 'Open' } as const;

const open = Effect.fn(function* (url: string) {
	const ran: string[] = [];
	const run = ({ actionName }: { readonly actionName: string }) =>
		Effect.sync(() => {
			ran.push(actionName);
			return { reply: null, commits: [] };
		});
	const label = { id: 'oak', name: 'Oak', start: at(9), end: at(10) };
	const labelsOf = (name: string) => {
		const among = (labels: ReadonlyArray<typeof label>) =>
			sourceOf(name, labels, [], { Duplicate: Open, Print: Open });
		return {
			...among([label]),
			list: ({ filters: { start, end } }: Asked) =>
				among(
					label.start <= (start?.[0].to ?? Infinity) && label.end >= (end?.[0].from ?? 0)
						? [label]
						: []
				).list(),
			run
		} as never;
	};
	const views = pagesOf(LabelAdmin, {
		title: 'Labels',
		fieldTypes,
		sources: Layer.mergeAll(
			Layer.succeed(queriesOf(Labels).Source, labelsOf('Labels')),
			Layer.succeed(queriesOf(Tags).Source, labelsOf('Tags')),
			Layer.succeed(queriesOf(Prints).Source, labelsOf('Prints')),
			Layer.succeed(queriesOf(Shelves).Source, {
				...sourceOf('Shelves', [{ id: 'oak', name: 'Oak' }], []),
				available: Effect.succeed({ Create: Open }),
				run
			})
		),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: '' })
	});
	const session = yield* visit('', { url, views, measured: true });
	yield* session.answered;
	return { ran, session };
});
type Session = Effect.Success<ReturnType<typeof visit>>;

const press = (session: Session, target: Locator.Locator) =>
	Effect.andThen(session.click(target), session.answered);
const iconsIn = (session: Session, target: Locator.Locator) =>
	session.root
		.all(Locator.inside(target, Locator.tag('path')))
		.map((node) => ('attrs' in node ? node.attrs?.['d'] : undefined));
const expectSameIcon = (session: Session, one: Locator.Locator, other: Locator.Locator) => {
	expect(iconsIn(session, one)).not.toEqual([]);
	expect(iconsIn(session, one)).toEqual(iconsIn(session, other));
};

test('an own action named Duplicate runs from the row and from the page, without a copy', () =>
	Effect.gen(function* () {
		const list = yield* open('/labels');
		yield* list.session.click(button('Actions for Oak'));
		yield* press(list.session, HtmlLocator.role('menuitem', { name: 'Print twice' }));
		expect(list.ran).toEqual(['Duplicate']);
		expect(list.session.history.current().url).toBe('/labels');

		const page = yield* open('/labels/oak');
		yield* press(page.session, button('Print twice'));
		expect(page.ran).toEqual(['Duplicate']);
		expect(page.session.history.current().url).toBe('/labels/oak');
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action named Duplicate runs from the search with the icon of an action', () =>
	Effect.gen(function* () {
		const { ran, session } = yield* open('/labels/oak');
		yield* session.click(button('Search everything'));
		yield* session.answered;
		yield* session.type(HtmlLocator.role('combobox', { name: 'Search' }), 'print');
		const option = (name: RegExp) => HtmlLocator.role('option', { name });
		expectSameIcon(session, option(/^Print twice/), option(/^Print once/));
		yield* press(session, option(/^Print twice/));
		expect(ran).toEqual(['Duplicate']);
		expect(session.history.current().url).toBe('/labels/oak');
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action named Duplicate runs from the calendar with the icon of an action', () =>
	Effect.gen(function* () {
		const opened = Effect.fn(function* (list: string) {
			const calendar = yield* open(`/${list}/calendar?view=week&day=2027-01-06`);
			yield* press(calendar.session, Locator.attr('data-slot', 'calendar-entry'));
			return calendar;
		});
		const tags = yield* opened('tags');
		const prints = yield* opened('prints');
		const drawn = iconsIn(tags.session, button('Print twice'));
		expect(drawn).toEqual(iconsIn(prints.session, button('Print once')));
		yield* press(tags.session, button('Print twice'));
		expect(tags.ran).toEqual(['Duplicate']);
		expect(tags.session.history.current().url).toContain('/tags/calendar');
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own form for a new record that asks for the id gets none from the old record', () =>
	Effect.gen(function* () {
		const { session } = yield* open('/shelves/new?copy-of=oak');
		yield* session.expect(input('Name (optional)')).toHaveValue('Oak');
		yield* session.expect(input('Id (optional)')).toHaveValue('');
		yield* session.expect(surface).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));
