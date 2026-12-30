import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { Locations } from './locations/Locations.ts';
import { button, surface, visit } from './testing/app.ts';
import { input, picker } from './testing/forms.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [kitchen] = set.locations as [(typeof set.locations)[number]];
const [room] = set.rooms as [(typeof set.rooms)[number]];
const screws = set.parts.find(({ name }) => name === 'Wood screws') as (typeof set.parts)[number];
const hall = { ...kitchen, floor: 'Level 9, wing Z' };
const sheet = set.parts.find(({ dataSheet }) => dataSheet)?.dataSheet ?? null;
const OFFICE = '4';
const RECEPTION = '10';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Seen = { readonly person: { readonly role: string }; readonly values: { id?: string } };

const { access } = Locations;
const setAccess = (changes: object) =>
	Object.assign(Object.getPrototypeOf(Locations), { access: { ...access, ...changes } });
afterEach(() => setAccess({}));

const open = Effect.fn(function* (url: string, person = OFFICE, fixtures = few) {
	const demo = yield* startDemo(fixtures);
	const session = yield* visit(demo.url, { url, person, measured: true });
	yield* session.answered;
	return { ...demo, session };
});
const press = (session: Session, target: Locator.Locator) =>
	Effect.andThen(session.click(target), session.answered);
const texts = (session: Session, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const menuItems = (session: Session) => texts(session, HtmlLocator.role('menuitem'));
const all = {
	filters: {},
	sort: { by: 'name', descending: false },
	take: 25,
	after: null
} as const;

test('a person copies a location from its row, and nothing is stored before they save', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* open('/locations');
			const named = Effect.map(
				client.LocationPage({ ...all, search: kitchen.name }),
				({ entries }) => entries.map(({ record }) => record)
			);
			yield* session.click(button(`Actions for ${kitchen.name}`));
			expect(menuItems(session)).toEqual(['Edit', 'Duplicate', 'Archive']);
			yield* press(session, HtmlLocator.role('menuitem', { name: 'Duplicate' }));
			expect(session.history.current().url).toBe(`/locations/new?copy-of=${kitchen.id}`);
			yield* session.expect(Locator.inside(surface, Locator.text('New location'))).toExist();
			yield* session
				.expect(Locator.inside(surface, Locator.text(`Copy of ${kitchen.name}`)))
				.toExist();
			yield* session.expect(input('Name')).toHaveValue(kitchen.name);
			yield* session.expect(input('Floor (optional)')).toHaveValue(kitchen.floor ?? '');
			yield* session.expect(input('Slug (optional)')).toHaveValue('');
			expect(yield* named).toHaveLength(1);

			yield* press(session, button('Create location'));
			yield* session.expect(surface).toBeAbsent();
			const [first, second] = yield* named;
			const copy = first?.id === kitchen.id ? second : first;
			const { id, slug, ...others } = kitchen;
			expect(copy).toMatchObject({ ...others, slug: null });
			expect(copy?.id).not.toBe(id);
			expect((yield* client.LocationDetails({ id }))?.record).toMatchObject({ ...kitchen, slug });
			const details = yield* client.LocationDetails({ id: copy?.id ?? '' });
			expect(details?.history).toHaveLength(1);
		})
	));

test('the page of a record offers the copy, and a person closes it without a question', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* open(`/locations/${kitchen.id}`);
			yield* press(session, button('Duplicate'));
			yield* session.expect(input('Name')).toHaveValue(kitchen.name);
			yield* press(session, button('Cancel'));
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe(`/locations/${kitchen.id}`);
			yield* press(session, button('Duplicate'));
			yield* session.type(input('Name'), 'Amber Attic');
			yield* session.expect(input('Slug (optional)')).toHaveValue('amber-attic');
		})
	));

test('a copy leaves out what the person may not change, and what is hidden on this record', () =>
	run(
		Effect.gen(function* () {
			setAccess({
				floor: {
					hidden: ({ person, values }: Seen) => person.role === 'reception' && values.id === hall.id
				}
			});
			const { client, session, traffic } = yield* open(
				`/locations/new?copy-of=${hall.id}`,
				RECEPTION,
				{ ...few, locations: [hall, ...few.locations.slice(1)] }
			);
			yield* session.expect(input('Name')).toHaveValue(hall.name);
			yield* session.expect(input('Floor (optional)')).toHaveValue('');
			expect(traffic.map(({ answered }) => answered).join()).not.toContain(hall.floor);
			expect(texts(session, surface).join()).not.toMatch(/Door sign|Text of the old website/);
			yield* session.type(input('Name'), 'Amber Attic');
			yield* press(session, button('Create location'));
			const { entries } = yield* client.LocationPage({ ...all, search: 'Amber Attic' });
			expect(entries.map(({ record }) => record)).toMatchObject([
				{ floor: null, doorSign: '', oldText: '', contact: hall.contact }
			]);
		})
	));

test('the sizes of a part come along with ids of their own, and its data sheet stays', () =>
	run(
		Effect.gen(function* () {
			const parts = few.parts.map((part) =>
				part.id === screws.id ? { ...part, dataSheet: sheet } : part
			);
			expect(sheet).not.toBeNull();
			const { client, session } = yield* open(`/parts/new?copy-of=${screws.id}`, OFFICE, {
				...few,
				parts
			});
			yield* session.type(input('Name'), 'Brass screws');
			yield* press(session, button('Create part'));
			const { entries } = yield* client.PartPage({ ...all, search: 'Brass screws' });
			const [copy] = entries.map(({ record }) => record);
			expect(copy).toMatchObject({ price: screws.price, madeIn: screws.madeIn, dataSheet: null });
			const withoutIds = (sizes: typeof screws.sizes = []) =>
				sizes.map(({ name, pack, price }) => ({ name, pack, price }));
			expect(withoutIds(copy?.sizes)).toEqual(withoutIds(screws.sizes));
			const ids = [...(copy?.sizes ?? []), ...screws.sizes].map(({ id }) => id);
			expect(new Set(ids).size).toBe(screws.sizes.length * 2);
		})
	));

test('a copy leaves out each picture with its small copy, and the old part keeps them', () =>
	run(
		Effect.gen(function* () {
			const { photo } = screws;
			expect(photo).not.toBeNull();
			const view = {
				id: 'front',
				photo: photo && { ...photo, key: `Part/${screws.id}/front` },
				description: 'From the front'
			};
			const parts = few.parts.map((part) =>
				part.id === screws.id ? { ...part, pictures: [view] } : part
			);
			const { client, session } = yield* open(`/parts/new?copy-of=${screws.id}`, OFFICE, {
				...few,
				parts
			});
			yield* session.type(input('Name'), 'Brass screws');
			yield* press(session, button('Create part'));
			const { entries } = yield* client.PartPage({ ...all, search: 'Brass screws' });
			const [copy] = entries.map(({ record }) => record);
			expect(copy).toMatchObject({
				photo: null,
				pictures: [{ photo: null, description: 'From the front' }]
			});
			expect(copy?.pictures?.[0]?.id).not.toBe(view.id);
			expect((yield* client.PartDetails({ id: screws.id }))?.record).toMatchObject({
				photo,
				pictures: [view]
			});
			const key = photo?.key ?? '';
			const smallOf = (id = '') => client.PartPictures({ pictures: [{ id, key }] });
			expect(yield* smallOf(screws.id)).toHaveLength(1);
			expect(yield* smallOf(copy?.id)).toEqual([]);
		})
	));

test('"Create another" fills the form with the same copy, and its sizes get ids of their own', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* open(`/parts/new?copy-of=${screws.id}`);
			yield* session.click(HtmlLocator.role('checkbox', { name: 'Create another' }));
			for (const name of ['Brass screws', 'Steel screws']) {
				yield* session.expect(input('Name')).toHaveValue(screws.name);
				yield* session
					.expect(Locator.inside(surface, Locator.text(`Copy of ${screws.name}`)))
					.toExist();
				yield* session.type(input('Name'), name);
				yield* press(session, button('Create part'));
			}
			const { entries } = yield* client.PartPage({ ...all, search: 'screws' });
			const made = entries.map(({ record }) => record).filter(({ id }) => id !== screws.id);
			expect(made.map(({ sizes }) => sizes?.length)).toEqual([
				screws.sizes.length,
				screws.sizes.length
			]);
			const ids = [...made, screws].flatMap(({ sizes }) => sizes ?? []).map(({ id }) => id);
			expect(new Set(ids).size).toBe(screws.sizes.length * 3);
		})
	));

test('a person from whom the prices are hidden copies a part without them', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* open(`/parts/new?copy-of=${screws.id}`, RECEPTION);
			yield* session.type(input('Name'), 'Brass screws');
			yield* press(session, button('Create part'));
			const { entries } = yield* client.PartPage({ ...all, search: 'Brass screws' });
			expect(entries.map(({ record }) => record)).toMatchObject([
				{ price: null, sizes: [], madeIn: screws.madeIn }
			]);
		})
	));

test('a room with an archived location is copied by an action of its own without the location', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* open(`/rooms/new?copy-of=${room.id}`, OFFICE, {
				...few,
				rooms: [{ ...room, locationId: kitchen.id }],
				locations: [{ ...kitchen, archived: true }, ...few.locations.slice(1)]
			});
			yield* session.expect(input('Name')).toHaveValue(room.name);
			yield* session.expect(picker('Location (optional)')).toHaveText('Choose a location');
			yield* session.type(input('Name'), 'Second studio');
			yield* press(session, button('Create room'));
			const { entries } = yield* client.RoomPage({ ...all, search: 'Second studio' });
			expect(entries.map(({ record }) => record)).toMatchObject([
				{ capacity: room.capacity, title: room.title, locationId: null }
			]);
		})
	));

test('a person without the right to create finds no copy, also by its address', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* open(`/rooms/${room.id}`, RECEPTION);
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText(room.name);
			yield* session.expect(button('Duplicate')).toBeAbsent();
			yield* session.follow(`/rooms/new?copy-of=${room.id}`);
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(input('Name')).toBeAbsent();
		})
	));

test('the address of a copy whose record is gone leads back to the list', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* open('/locations/new?copy-of=gone');
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/locations');
		})
	));
