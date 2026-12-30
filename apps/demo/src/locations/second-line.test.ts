import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { NearName, WatchNames } from '#repo/ui/internal';
import { generateFixtures } from '../fixtures.ts';
import { button, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from '../rooms/Rooms.ts';
import { Locations } from './Locations.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first, ...others] = set.locations as [(typeof set.locations)[number]];
const NAME = 'Pantry';
const slugs: Readonly<Record<string, string | null>> = {
	1: 'pantry-east',
	2: 'pantry-west',
	3: null
};
const locations = [first, ...others].slice(0, 3).map((location) => ({
	...location,
	name: NAME,
	slug: slugs[location.id] ?? null
}));
const [room] = set.rooms as [(typeof set.rooms)[number]];
const [repair] = set.repairs as [(typeof set.repairs)[number]];
const few = {
	...set,
	bookings: [],
	repairs: [{ ...repair, archived: false, roomId: room.id }],
	locations,
	rooms: [{ ...room, type: 'meeting' as const, locationId: '1' }]
};
const RECEPTION = '10';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Viewed = { readonly person: { readonly role: string }; readonly values: { id?: string } };

const { access } = Locations;
const { subtitle, filters } = Rooms;
const setAccess = (changes: object) =>
	Object.assign(Object.getPrototypeOf(Locations), { access: { ...access, ...changes } });
const setRooms = (changes: object) =>
	Object.assign(Object.getPrototypeOf(Rooms), { subtitle, filters, ...changes });
afterEach(() => {
	setAccess({});
	setRooms({});
});
const hideFromReception = (hidden: (viewed: Viewed) => boolean) =>
	setAccess({
		slug: { hidden: (viewed: Viewed) => viewed.person.role === 'reception' && hidden(viewed) }
	});

const open = Effect.fn(function* (url: string, options: Parameters<typeof visit>[1] = {}) {
	const { url: api } = yield* startDemo(few);
	const session = yield* visit(api, { url, ...options });
	yield* session.answered;
	return session;
});

const texts = (session: Session, locator: Parameters<Session['root']['all']>[0]) =>
	session.root.all(locator).map(Locator.textOf);
const names = (session: Session) =>
	texts(session, Locator.inside(Locator.tag('tbody'), Locator.tag('a')))
		.filter((text) => text.startsWith(NAME))
		.sort();
const heading = (session: Session) =>
	texts(session, Locator.inside(Locator.tag('main'), Locator.tag('h1')));

test('a list tells records of one name apart, and says nothing where the value is empty', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open('/locations');
			expect(names(session)).toEqual([NAME, `${NAME}pantry-east`, `${NAME}pantry-west`]);
		})
	));

test('a list with a column for the value has it once', () =>
	run(
		Effect.gen(function* () {
			const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
			yield* store.set('1/columns.Locations', '{"slug":true}');
			const session = yield* open('/locations', { store });
			expect(names(session)).toEqual([NAME, NAME, NAME]);
			yield* session.expect(Locator.text('pantry-east')).toExist();
		})
	));

test('a person from whom the value of one record is hidden reads the others', () =>
	run(
		Effect.gen(function* () {
			hideFromReception(({ values }) => values.id !== '2');
			const session = yield* open('/locations', { person: RECEPTION });
			expect(names(session)).toEqual([NAME, NAME, `${NAME}pantry-west`]);
			yield* session.follow('/locations/1');
			yield* session.answered;
			expect(heading(session)).toEqual([NAME]);
			yield* session.expect(Locator.text('pantry-east')).toBeAbsent();
		})
	));

test('a page has the line below its title, and a page with a row for the value has it once', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open('/locations/1');
			expect(texts(session, Locator.text('pantry-east'))).toEqual(['pantry-east']);
			expect(texts(session, Locator.tag('dt'))).not.toContain('Slug');

			setRooms({ subtitle: 'type' });
			yield* session.follow(`/rooms/${room.id}`);
			yield* session.answered;
			expect(texts(session, Locator.text('Meeting room'))).toEqual(['Meeting room']);
			expect(texts(session, Locator.tag('dd'))).toContain('Meeting room');
		})
	));

test('a preview has the line below its title', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open('/locations');
			session.inputs('');
			yield* session.play.mounted(NearName, undefined);
			yield* session.progressed;
			const related = { resource: 'Locations', id: '1', name: NAME, anchor: 'related-1' };
			yield* session.play.mounted(WatchNames, related);
			yield* session.progressed;
			yield* session.answered;
			const card = Locator.attr('data-slot', 'preview-card-content');
			expect(texts(session, Locator.inside(card, Locator.tag('p'))).slice(0, 2)).toEqual([
				NAME,
				'pantry-east'
			]);
		})
	));

const optionsIn = (session: Session) =>
	texts(session, HtmlLocator.role('option')).filter((text) => text.startsWith(NAME));

test('a box to choose a record tells records of one name apart', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(`/rooms/${room.id}/edit`, { measured: true });
			yield* session.click(HtmlLocator.role('combobox', { name: 'Location (optional)' }));
			yield* session.answered;
			expect(optionsIn(session)).toEqual([`${NAME}pantry-east`, `${NAME}pantry-west`, NAME]);
		})
	));

test('a box has the second line in the words of its field', () =>
	run(
		Effect.gen(function* () {
			setRooms({ subtitle: 'type' });
			const session = yield* open(`/repairs/${repair.id}/edit`, { measured: true });
			yield* session.click(HtmlLocator.role('combobox', { name: 'Room' }));
			yield* session.answered;
			expect(texts(session, HtmlLocator.role('option'))).toEqual([`${room.name}Meeting room`]);
		})
	));

test('a filter by a record has the second line, and a person from whom it is hidden reads names', () =>
	run(
		Effect.gen(function* () {
			setRooms({ filters: ['locationId'] });
			hideFromReception(() => true);
			for (const [person, offered] of [
				['1', [`${NAME}pantry-east`, `${NAME}pantry-west`, NAME]],
				[RECEPTION, [NAME, NAME, NAME]]
			] as const) {
				const session = yield* open('/rooms', { person, measured: true });
				yield* session.click(button('All locations'));
				yield* session.answered;
				expect(optionsIn(session)).toEqual(offered);
			}
		})
	));
