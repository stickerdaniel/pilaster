import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import type { PanelSources } from '#repo/core/internal';
import { button, visit } from './testing/app.ts';
import { deskIn, houseWith, WHOLE, type Kept } from './testing/house.ts';

const OFFICE = '1';
const RECEPTION = '10';
const FIRST = ['Rooms', 'Bookings', 'Repairs', 'People', 'Parcels'];
const ALL = button('All resources');
const FIELD = HtmlLocator.label('Find a resource');
const PANEL = HtmlLocator.role('dialog', { name: /^All resources/ });

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope | KeyValueStore.KeyValueStore>) =>
	Effect.runPromise(Effect.scoped(Effect.provide(scenario, KeyValueStore.layerMemory)));

const serverWith = (
	pins: Record<string, readonly string[]> = {}
): Kept & { pins: typeof pins } => ({
	pins,
	get: (person) => pins[person] ?? null,
	set: (person, next) => void (pins[person] = next)
});

const freshStore = Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);

const opens = Effect.fn(function* (
	server: Kept,
	{
		person = OFFICE,
		url = '/rooms',
		store,
		source = deskIn(person, server),
		groups = WHOLE,
		measured = false
	}: {
		readonly person?: string;
		readonly url?: string;
		readonly store?: KeyValueStore.KeyValueStore;
		readonly source?: Pick<PanelSources, 'arrange' | 'pulse'>;
		readonly groups?: Parameters<typeof houseWith>[0];
		readonly measured?: boolean;
	} = {}
) {
	const session = yield* visit('', {
		person,
		url,
		measured,
		store: store ?? (yield* KeyValueStore.KeyValueStore),
		views: houseWith(groups, source) as never
	});
	yield* session.answered;
	return session;
});
type Session = Effect.Success<ReturnType<typeof opens>>;

const MENU = HtmlLocator.role('navigation', { name: 'Menu' });
const linksIn = (session: Session, name: string) =>
	session.root
		.all(
			Locator.inside(
				MENU,
				Locator.inside(HtmlLocator.role('list', { name }), HtmlLocator.role('link'))
			)
		)
		.map(Locator.textOf);
const pinnedIn = (session: Session) => linksIn(session, 'Pinned');
const recentIn = (session: Session) => linksIn(session, 'Recent');
const go = Effect.fn(function* (session: Session, url: string) {
	yield* session.follow(url);
	yield* session.answered;
});
const press = Effect.fn(function* (session: Session, name: string) {
	yield* session.click(button(name));
	yield* session.answered;
});
const inPanel = (session: Session) =>
	session.root.all(Locator.inside(PANEL, HtmlLocator.role('link'))).map(Locator.textOf);

const groupOf = (count: number) => ({
	Spaces: Array.from({ length: count }, (_, index) => `Place ${String.fromCharCode(65 + index)}`)
});

test('up to 12 entries a person has one menu, and from 13 on a list of their own', () =>
	run(
		Effect.gen(function* () {
			const twelve = yield* opens(serverWith(), { url: '/place-a', groups: groupOf(11) });
			expect(linksIn(twelve, 'Spaces')).toHaveLength(12);
			yield* twelve.expect(ALL).toBeAbsent();
			const thirteen = yield* opens(serverWith(), { url: '/place-a', groups: groupOf(12) });
			yield* thirteen.expect(ALL).toExist();
			expect(linksIn(thirteen, 'Spaces')).toEqual([]);
			expect(pinnedIn(thirteen)).toEqual(['Place A']);
			const withLenses = yield* opens(serverWith(), {
				url: '/place-a',
				groups: { ...groupOf(9), Upkeep: ['Repairs'] }
			});
			yield* withLenses.expect(ALL).toExist();
		})
	));

test('on the first day a person has the pins of the project, and what they open stands under them', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(serverWith());
			expect(pinnedIn(session)).toEqual(FIRST);
			yield* session
				.expect(Locator.inside(MENU, Locator.text('What you open will appear here.')))
				.toExist();
			yield* go(session, '/door-codes');
			yield* go(session, '/vouchers');
			yield* go(session, '/door-codes');
			yield* go(session, '/repairs');
			expect(recentIn(session)).toEqual(['Vouchers', 'Door codes']);
			for (const url of ['/keys', '/doors', '/stock']) yield* go(session, url);
			expect(recentIn(session)).toEqual(['Stock', 'Doors', 'Keys', 'Vouchers']);
		})
	));

test('a pin stands on another device within 30 seconds and stays after a reload', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith();
			const desktop = yield* opens(server);
			const phone = yield* opens(server, { store: yield* freshStore });
			yield* desktop.click(ALL);
			yield* desktop.answered;
			yield* press(desktop, 'Pin Door codes');
			expect(pinnedIn(desktop)).toEqual([...FIRST, 'Door codes']);
			expect(pinnedIn(phone)).toEqual(FIRST);
			yield* phone.wait('30 seconds');
			yield* phone.answered;
			expect(pinnedIn(phone)).toEqual([...FIRST, 'Door codes']);
			expect(pinnedIn(yield* opens(server))).toEqual([...FIRST, 'Door codes']);
		})
	));

test('two devices that change the pins of the first day keep both changes', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith();
			const one = yield* opens(server);
			const other = yield* opens(server, { store: yield* freshStore });
			for (const [session, name] of [
				[one, 'Pin Rooms'],
				[other, 'Pin Keys']
			] as const) {
				yield* session.click(ALL);
				yield* session.answered;
				yield* press(session, name);
			}
			const both = ['Bookings', 'Repairs', 'People', 'Parcels', 'Keys'];
			expect(server.pins[OFFICE]).toEqual(both);
			for (const session of [one, other]) {
				yield* session.wait('30 seconds');
				yield* session.answered;
			}
			expect([pinnedIn(one), pinnedIn(other)]).toEqual([both, both]);
		})
	));

test('Alt and an arrow move a pin, and a screen reader hears its place', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith();
			const session = yield* opens(server);
			const pin = Locator.inside(
				HtmlLocator.role('list', { name: 'Pinned' }),
				HtmlLocator.role('link', { name: 'Repairs' })
			);
			yield* session.keydown(pin, 'ArrowUp', { alt: true });
			yield* session.answered;
			expect(server.pins[OFFICE]).toEqual(['Rooms', 'Repairs', 'Bookings', 'People', 'Parcels']);
			expect(pinnedIn(session)).toEqual(server.pins[OFFICE]);
			yield* session.expect(Locator.text('Repairs, number 2 of 5')).toExist();
			yield* session.keydown(pin, 'ArrowUp');
			yield* session.play.expectIgnored();
			expect(pinnedIn(session)).toEqual(server.pins[OFFICE]);
		})
	));

test('a pin without the right is out of the menu, its lens too, and comes back with the right', () =>
	run(
		Effect.gen(function* () {
			const pins = ['People', 'Keys', 'Repairs/list/DueThisWeek'];
			const server = serverWith({ [OFFICE]: pins, [RECEPTION]: pins });
			const reception = yield* opens(server, { person: RECEPTION });
			expect(pinnedIn(reception)).toEqual(['Keys', 'Due this week']);
			yield* reception.click(ALL);
			yield* reception.answered;
			expect(inPanel(reception)).not.toContain('People');
			expect(inPanel(reception)).not.toContain('Audit log');
			expect(pinnedIn(yield* opens(server))).toEqual(['People', 'Keys', 'Due this week']);
		})
	));

test('the field finds names, then groups, then other words, and Escape clears before it closes', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(serverWith(), { url: '/door-codes' });
			yield* session.click(ALL);
			yield* session.answered;
			const found = Effect.fn(function* (text: string) {
				yield* session.type(FIELD, text);
				yield* session.settled;
				return inPanel(session).map((hit) => hit.split(/ (?:Access|Events|Post)/)[0]);
			});
			expect(yield* found('pin')).toEqual(['Door codes']);
			expect((yield* found('post')).slice(0, 2)).toEqual(['Parcels', 'Letters']);
			expect((yield* found('event')).slice(0, 3)).toEqual(['Events', 'Event series', 'Speakers']);
			expect((yield* found('code'))[0]).toBe('Door codes');
			expect(inPanel(session)[0]).toMatch(/Opened \w{3} \d+$/);
			yield* session.keydown(FIELD, 'Escape');
			yield* session.settled;
			yield* session.expect(FIELD).toHaveValue('');
			yield* session.expect(PANEL).toExist();
		})
	));

test('the search shows what a person opened last, and leaves it out of the other pages', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(serverWith(), { measured: true });
			for (const url of ['/door-codes', '/vouchers']) yield* go(session, url);
			yield* press(session, 'Search everything');
			const inGroup = (name: string) =>
				session.root
					.all(Locator.inside(HtmlLocator.role('group', { name }), HtmlLocator.role('option')))
					.map((row) => Locator.textOf(row).replace(/\s+/g, ' ').trim());
			expect(inGroup('Recently opened')).toEqual([
				expect.stringMatching(/^Vouchers/),
				expect.stringMatching(/^Door codes/)
			]);
			expect(inGroup('Pages')).toContainEqual(expect.stringMatching(/^Keys/));
			expect(inGroup('Pages')).not.toContainEqual(expect.stringMatching(/^Vouchers/));
		})
	));

test('a second person at the same browser sees nothing of what the first one opened or pinned', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith({ [OFFICE]: ['Vouchers'] });
			const first = yield* opens(server);
			yield* go(first, '/door-codes');
			expect([pinnedIn(first), recentIn(first)]).toEqual([['Vouchers'], ['Door codes', 'Rooms']]);
			const second = yield* opens(server, { person: RECEPTION });
			expect(pinnedIn(second)).toEqual(FIRST.filter((name) => name !== 'People'));
			expect(recentIn(second)).toEqual([]);
		})
	));

test('a browser that refuses to store has the menu, without memory', () =>
	run(
		Effect.gen(function* () {
			const refuse = Effect.fail(
				new KeyValueStore.KeyValueStoreError({ message: 'The store is full', method: 'set' })
			);
			const memory = yield* freshStore;
			const store = {
				...memory,
				keys: refuse,
				set: (key: string, value: string | Uint8Array) =>
					key.startsWith(`${OFFICE}/`) ? refuse : memory.set(key, value)
			};
			const server = serverWith({ [OFFICE]: ['Vouchers'] });
			const session = yield* opens(server, { store });
			yield* go(session, '/door-codes');
			expect([pinnedIn(session), recentIn(session)]).toEqual([
				['Vouchers'],
				['Door codes', 'Rooms']
			]);
			expect(recentIn(yield* opens(server, { store }))).toEqual(['Rooms']);
		})
	));

test('a change that the server refuses goes back, with the reason', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(serverWith(), {
				source: {
					...deskIn(OFFICE, serverWith()),
					arrange: () => Effect.fail({ _tag: 'Rejected' })
				}
			});
			yield* session.click(ALL);
			yield* session.answered;
			yield* press(session, 'Pin Keys');
			expect(pinnedIn(session)).toEqual(FIRST);
			yield* session
				.expect(
					Locator.inside(MENU, Locator.text('A menu holds at most 30 pins. Remove one first.'))
				)
				.toExist();
		})
	));

test('a pin that was on its way when the page reloaded arrives, and stays in place meanwhile', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith({ [OFFICE]: ['Rooms'] });
			const lost = yield* opens(server, {
				source: { ...deskIn(OFFICE, server), arrange: () => Effect.never }
			});
			yield* lost.click(ALL);
			yield* lost.settled;
			yield* lost.click(button('Pin Keys'));
			yield* lost.settled;
			expect(pinnedIn(lost)).toEqual(['Rooms', 'Keys']);
			expect(server.pins[OFFICE]).toEqual(['Rooms']);
			const again = yield* opens(server);
			expect(pinnedIn(again)).toEqual(['Rooms', 'Keys']);
			expect(server.pins[OFFICE]).toEqual(['Rooms', 'Keys']);
		})
	));
