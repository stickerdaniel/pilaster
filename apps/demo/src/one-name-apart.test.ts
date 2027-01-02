import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { button, visit } from './testing/app.ts';
import { fromKeeper, KEEPER, OFFICE, openKennel, rules } from './testing/kennel.ts';

afterEach(() => {
	delete rules.owner;
	delete rules.ownerOfDog;
	delete rules.house;
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const MONDAY = new Date(2027, 0, 4).getTime();
const WEEK = '/stays/calendar?view=week&day=2027-01-06';
const ENTRY = Locator.attr('data-slot', 'calendar-entry');

type Client = Effect.Success<ReturnType<typeof openKennel>>['client'];

const open = Effect.fn(function* (
	url: string,
	person = OFFICE,
	fill: (client: Client) => Effect.Effect<unknown, unknown> = () => Effect.void
) {
	const { views, client } = yield* openKennel(MONDAY);
	yield* Effect.orDie(fill(client));
	const session = yield* visit('', { url, person, views, measured: true });
	yield* session.answered;
	return session;
});
type Session = Effect.Success<ReturnType<typeof open>>;

const texts = (session: Session, where: Locator.Locator) =>
	session.root.all(where).map(Locator.textOf);
const named = (session: Session, where: Locator.Locator, name: string) =>
	session.root.all(where).map((node) => ('attrs' in node ? String(node.attrs?.[name] ?? '') : ''));
const press = (session: Session, at: Locator.Locator) =>
	Effect.andThen(session.click(at), session.answered);
const pressFirst = (session: Session, where: Locator.Locator) => {
	const [id = ''] = named(session, where, 'id');
	return press(session, Locator.and(where, Locator.attr('id', id)));
};
const ticks = (session: Session) =>
	named(session, Locator.inside(Locator.attr('aria-label', 'Boxes'), Locator.tag('li')), 'title');

const offeredDogs = Effect.fn(function* (session: Session) {
	yield* press(session, button('New stay'));
	yield* press(session, HtmlLocator.role('combobox', { name: 'Dog' }));
	return texts(session, HtmlLocator.role('option')).filter((text) => text.startsWith('Bella'));
});

const onlyEntries = Effect.fn(function* (session: Session) {
	yield* pressFirst(session, button('Actions for Bella'));
	return texts(session, HtmlLocator.role('menuitem')).filter((text) => text.startsWith('Only'));
});

test('a form and a filter offer two dogs of one name with the names of their owners', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open('/stays');
			yield* press(session, button('All dogs'));
			const both = ['BellaEmil Diehl', 'BellaFinn Maurer'];
			expect(texts(session, HtmlLocator.role('option')).toSorted()).toEqual(both);
			yield* press(session, button('All dogs'));
			expect((yield* offeredDogs(session)).toSorted()).toEqual(both);
		})
	));

test.each([
	['the name of an owner', 'owner'],
	['the owner of a dog', 'ownerOfDog']
] as const)('a person from whom %s is hidden reads no owner beside a dog', (_, rule) =>
	run(
		Effect.gen(function* () {
			rules[rule] = fromKeeper;
			const session = yield* open('/stays', KEEPER);
			yield* press(session, button('All dogs'));
			expect(texts(session, HtmlLocator.role('option'))).toEqual(['Bella', 'Bella']);
			yield* press(session, button('All dogs'));
			expect((yield* onlyEntries(session))[0]).toBe('Only Bella');
		})
	)
);

test('a person from whom the name of an owner is hidden reads none in the calendar', () =>
	run(
		Effect.gen(function* () {
			rules.owner = fromKeeper;
			const session = yield* open(WEEK, KEEPER);
			expect(texts(session, ENTRY)).toEqual(['Bella, Box 1', 'Bella, Box 1']);
			yield* pressFirst(session, ENTRY);
			expect(session.root.frames().join()).not.toMatch(/Emil|Finn/);
		})
	));

test('the menu of a row names the one dog and the one box that the list will keep', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open('/stays');
			const first = yield* onlyEntries(session);
			expect([
				['Only Bella (Emil Diehl)', 'Only Emil Diehl', 'Only Box 1 (North)'],
				['Only Bella (Finn Maurer)', 'Only Finn Maurer', 'Only Box 1 (South)']
			]).toContainEqual(first);
		})
	));

test('the ticks beside a calendar and the heads of a day tell two boxes of one name apart', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(WEEK);
			expect(ticks(session).toSorted()).toEqual(['Box 1, North', 'Box 1, South']);
			yield* session.follow('/stays/calendar?view=day&day=2027-01-06');
			yield* session.answered;
			const head = Locator.attr('data-slot', 'calendar-head');
			const heads = texts(session, head).join();
			expect(heads).toContain('Box 1North, 4 m²');
			expect(heads).toContain('Box 1South, 6 m²');
		})
	));

test('a tick names the box alone for a person from whom its house is hidden', () =>
	run(
		Effect.gen(function* () {
			rules.house = fromKeeper;
			const session = yield* open(WEEK, KEEPER);
			expect(ticks(session)).toEqual(['Box 1', 'Box 1']);
			expect(session.root.frames().join()).not.toMatch(/North|South/);
		})
	));

test.each(['week', 'month'])(
	'a bar of a %s and its card tell the second field of the name',
	(view) =>
		run(
			Effect.gen(function* () {
				const session = yield* open(`/stays/calendar?view=${view}&day=2027-01-06`);
				const box = view === 'week' ? ', Box 1' : '';
				expect(texts(session, ENTRY)).toEqual([
					`Bella, Emil Diehl${box}`,
					`Bella, Finn Maurer${box}`
				]);
				expect(named(session, ENTRY, 'aria-label')[0]).toMatch(/^Bella, Emil Diehl, Box 1, Monday/);
				yield* pressFirst(session, ENTRY);
				expect(texts(session, Locator.tag('dt'))).toEqual(['Time', 'Owner', 'Box']);
				expect(texts(session, Locator.tag('dd')).slice(1)).toEqual([
					'Emil Diehl',
					'Box 1North, 4 m²'
				]);
			})
		)
);

test('the page of a stay has a row that leads to its dog', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open('/stays/t1');
			const main = Locator.tag('main');
			expect(texts(session, Locator.inside(main, Locator.tag('h1')))).toEqual(['Bella']);
			expect(texts(session, Locator.inside(main, Locator.tag('dt')))[0]).toBe('Dog');
			const links = Locator.inside(Locator.inside(main, Locator.tag('dd')), Locator.tag('a'));
			expect(named(session, links, 'href')[0]).toBe('/dogs/d1');
		})
	));

test('a search beside the calendar tells two boxes apart that are beyond the first 50', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(WEEK, OFFICE, (client) =>
				Effect.gen(function* () {
					for (let size = 1; size <= 50; size += 1)
						yield* client.CreateBox({
							id: `b${size}`,
							name: `Box 2 ${size}`,
							house: 'north',
							size
						});
					for (const house of ['north', 'south'] as const) {
						yield* client.CreateBox({ id: house, name: 'Tent', house, size: 1 });
						yield* client.CreateStay({
							id: `in ${house}`,
							dogId: 'd1',
							ownerId: 'emil',
							boxId: house,
							start: MONDAY,
							end: MONDAY + 86_400_000
						});
					}
				})
			);
			yield* session.type(HtmlLocator.label('Find a box'), 'tent');
			yield* session.wait('1 second');
			yield* session.answered;
			expect(ticks(session).toSorted()).toEqual(['Tent, North', 'Tent, South']);
		})
	));

test('a record that is named by a relation gives no second line', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open('/bills', OFFICE, (client) =>
				client.CreateBath({ id: 'b1', name: 'Long bath', stayId: 't1' })
			);
			yield* press(session, button('All baths'));
			expect(texts(session, HtmlLocator.role('option'))).toEqual(['Long bath']);
			yield* press(session, button('All baths'));
			yield* session.follow('/baths');
			yield* session.answered;
			const rows = Locator.inside(Locator.tag('tbody'), Locator.tag('a'));
			expect(texts(session, rows)).toEqual(['Long bath']);
		})
	));
