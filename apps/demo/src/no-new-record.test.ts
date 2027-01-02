import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { button, visit } from './testing/app.ts';
import { fromKeeper, KEEPER, OFFICE, openCattery, rules } from './testing/cattery.ts';

afterEach(() => {
	for (const field of ['name', 'note', 'tame', 'kind', 'catId'] as const) delete rules[field];
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const open = Effect.fn(function* (url: string, person = KEEPER) {
	const { views } = yield* openCattery;
	const session = yield* visit('', { url, person, views, measured: true });
	yield* session.answered;
	return session;
});
type Session = Effect.Success<ReturnType<typeof open>>;

const press = (session: Session, at: Locator.Locator) =>
	Effect.andThen(session.click(at), session.answered);
const texts = (session: Session, where: Locator.Locator) =>
	session.root.all(where).map(Locator.textOf);

const fixedOnceSet: typeof rules.kind = { readOnly: ({ values }) => values.kind !== undefined };

const offers = {
	'a list': Effect.fn(function* (person: string) {
		const session = yield* open('/cats', person);
		return texts(session, button('New cat'));
	}),
	'a calendar': Effect.fn(function* (person: string) {
		const session = yield* open('/visits/calendar', person);
		return texts(session, button('New visit'));
	}),
	'the free time of a calendar': Effect.fn(function* (person: string) {
		const session = yield* open('/visits/calendar?view=day&day=2027-01-06', person);
		return session.root.all(Locator.attr('data-free'));
	}),
	'the menu of a row': Effect.fn(function* (person: string) {
		const session = yield* open('/cats', person);
		yield* press(session, button('Actions for Misty'));
		return texts(session, HtmlLocator.role('menuitem')).filter((text) => text === 'Duplicate');
	}),
	'the search on the list': Effect.fn(function* (person: string) {
		const session = yield* open('/cats', person);
		yield* press(session, button('Search everything'));
		return texts(session, HtmlLocator.role('option')).filter((text) => text.startsWith('New cat'));
	}),
	'the search on another page': Effect.fn(function* (person: string) {
		const session = yield* open('/owners', person);
		yield* press(session, button('Search everything'));
		yield* session.type(HtmlLocator.role('combobox', { name: 'Search' }), 'new');
		yield* session.wait('300 millis');
		yield* session.answered;
		return texts(session, HtmlLocator.role('option')).filter((text) => text.startsWith('New cat'));
	}),
	'the choice of a cat': Effect.fn(function* (person: string) {
		const session = yield* open('/visits/new', person);
		yield* press(session, HtmlLocator.role('combobox', { name: 'Cat' }));
		return texts(session, HtmlLocator.role('option')).filter((text) => text.startsWith('New cat'));
	})
};

test.each([
	['a list', 'name'],
	['a calendar', 'catId'],
	['the free time of a calendar', 'catId'],
	['the menu of a row', 'name'],
	['the search on the list', 'name'],
	['the search on another page', 'name'],
	['the choice of a cat', 'name']
] as const)('%s offers no new record to a person who may not fill in its %s', (place, needed) =>
	run(
		Effect.gen(function* () {
			expect(yield* offers[place](KEEPER)).toHaveLength(1);
			rules[needed] = { readOnly: fromKeeper };
			expect(yield* offers[place](KEEPER)).toEqual([]);
			expect(yield* offers[place](OFFICE)).toHaveLength(1);
		})
	)
);

test('the choice says that the person may choose a cat, and not create one', () =>
	run(
		Effect.gen(function* () {
			rules.name = { hidden: fromKeeper };
			const session = yield* open('/visits/new');
			yield* press(session, HtmlLocator.role('combobox', { name: 'Cat' }));
			yield* session.type(HtmlLocator.label('Search cat'), 'Nobody');
			yield* session.wait('300 millis');
			yield* session.answered;
			yield* session
				.expect(Locator.text('You can choose a cat, but not create one.', { exact: false }))
				.toExist();
		})
	));

test.each([
	['a note that may stay empty', () => (rules.note = { readOnly: fromKeeper })],
	['a tick that starts as no', () => (rules.tame = { hidden: fromKeeper })],
	[
		'a name that another tick opens',
		() => (rules.name = { readOnly: (viewed) => fromKeeper(viewed) && viewed.values.tame !== true })
	],
	['a kind that is fixed once it is set', () => (rules.kind = fixedOnceSet)]
])('a person who may not fill in %s still gets a new cat', (_, close) =>
	run(
		Effect.gen(function* () {
			close();
			expect(yield* offers['a list'](KEEPER)).toHaveLength(1);
		})
	)
);

test.each([
	['New cat', button('New cat'), undefined],
	['Duplicate', button('Actions for Misty'), HtmlLocator.role('menuitem', { name: 'Duplicate' })]
] as const)(
	'"%s" asks for the kind that is fixed once it is set, and the cat is stored',
	(_, start, then) =>
		run(
			Effect.gen(function* () {
				rules.kind = fixedOnceSet;
				const { views, client } = yield* openCattery;
				const session = yield* visit('', { url: '/cats', person: KEEPER, views, measured: true });
				yield* session.answered;
				yield* press(session, start);
				if (then) yield* press(session, then);
				yield* session.type(HtmlLocator.label('Name'), 'Kit');
				yield* press(session, HtmlLocator.role('combobox', { name: 'Kind' }));
				yield* press(session, HtmlLocator.role('option', { name: 'Tom' }));
				yield* press(session, button('Create cat'));
				const asked = { search: '', filters: {}, sort: { by: 'id', descending: false }, take: 25 };
				const { entries } = yield* client.CatPage({ ...asked, after: null } as never);
				expect(entries.map(({ record }) => [record.name, record.kind])).toContainEqual([
					'Kit',
					'tom'
				]);
			})
		)
);
