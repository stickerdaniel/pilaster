import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import type { PanelSources } from '#repo/core/internal';
import { button, visit } from './testing/app.ts';
import { deskIn, houseWith, nameOf, WHOLE, type Kept } from './testing/house.ts';

const OFFICE = '1';
const RECEPTION = '10';
const FIRST = ['Rooms', 'Bookings', 'Repairs', 'People', 'Parcels'];
const ALL = button('All resources');
const FIELD = HtmlLocator.label('Find a resource');
const PANEL = HtmlLocator.role('dialog', { name: /^All resources/ });

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope | KeyValueStore.KeyValueStore>) =>
	Effect.runPromise(Effect.scoped(Effect.provide(scenario, KeyValueStore.layerMemory)));

const serverWith = (pins: Record<string, readonly string[]> = {}): Kept & { pins: typeof pins } => {
	const inputs = new Map<string, string>();
	return {
		pins,
		get: (person) => pins[person] ?? null,
		set: (person, next) => void (pins[person] = next),
		inputOf: (commandId) => inputs.get(commandId),
		take: (commandId, input) => void inputs.set(commandId, input)
	};
};

const freshStore = Effect.provide(
	KeyValueStore.KeyValueStore,
	Layer.fresh(KeyValueStore.layerMemory)
);

const opens = Effect.fn(function* (
	server: Kept,
	{
		person = OFFICE,
		url = '/rooms',
		store,
		source = deskIn(person, server),
		groups = WHOLE,
		house = {},
		measured = false
	}: {
		readonly person?: string;
		readonly url?: string;
		readonly store?: KeyValueStore.KeyValueStore;
		readonly source?: Pick<PanelSources, 'arrange' | 'pulse'>;
		readonly groups?: Parameters<typeof houseWith>[0];
		readonly house?: Parameters<typeof houseWith>[2];
		readonly measured?: boolean;
	} = {}
) {
	const session = yield* visit('', {
		person,
		url,
		measured,
		store: store ?? (yield* KeyValueStore.KeyValueStore),
		views: houseWith(groups, source, house) as never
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

const alertsIn = (session: Session) =>
	session.root.all(HtmlLocator.role('alert')).map(Locator.textOf);
const optionsIn = (session: Session, name: string) =>
	session.root
		.all(Locator.inside(HtmlLocator.role('group', { name }), HtmlLocator.role('option')))
		.map((row) => Locator.textOf(row).replace(/\s+/g, ' ').trim());
const openAll = Effect.fn(function* (session: Session) {
	yield* session.click(ALL);
	yield* session.answered;
});
const pinOf = (name: string) =>
	Locator.inside(HtmlLocator.role('list', { name: 'Pinned' }), HtmlLocator.role('link', { name }));
const pressAltUp = Effect.fn(function* (session: Session, name: string) {
	yield* session.keydown(pinOf(name), 'ArrowUp', { alt: true });
	yield* session.answered;
});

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
			expect(recentIn(session)).toEqual(['Stock', 'Doors', 'Keys', 'Door codes']);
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

test('the field finds a name whose marks a person leaves out, and marks the whole part', () =>
	run(
		Effect.gen(function* () {
			const groups = { ...groupOf(12), Streets: ['Große Straßen', 'Höfe'] };
			const session = yield* opens(serverWith(), { url: '/place-a', groups });
			yield* openAll(session);
			yield* session.type(FIELD, 'strasse');
			yield* session.settled;
			expect(inPanel(session)).toEqual([expect.stringMatching(/^Große Straßen/)]);
			const marked = Locator.inside(PANEL, Locator.tag('b'));
			expect(session.root.all(marked).map(Locator.textOf)).toEqual(['Straße']);
			yield* session.type(FIELD, 'strassen grosse');
			yield* session.settled;
			expect(inPanel(session)).toEqual([expect.stringMatching(/^Große Straßen/)]);
			expect(session.root.all(marked).map(Locator.textOf)).toEqual(['Große', 'Straßen']);
			yield* session.type(FIELD, 'hofe');
			yield* session.settled;
			expect(inPanel(session)).toEqual([expect.stringMatching(/^Höfe/)]);
		})
	));

test('the search shows what a person opened last, and leaves it out of the other pages', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(serverWith(), { measured: true });
			for (const url of ['/door-codes', '/vouchers']) yield* go(session, url);
			yield* press(session, 'Search everything');
			const inGroup = (name: string) => optionsIn(session, name);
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

test('a person keeps the pins of the first day when the server is away for the first change', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith();
			const { arrange, pulse } = deskIn(OFFICE, server);
			let isAway = false;
			const down = Effect.fail({ _tag: 'Unknown' });
			const session = yield* opens(server, {
				source: {
					arrange: (...step) => Effect.suspend(() => (isAway ? down : arrange(...step))),
					pulse: (held) => Effect.suspend(() => (isAway ? down : pulse(held)))
				}
			});
			yield* openAll(session);
			isAway = true;
			for (const name of ['Pin Keys', 'Pin Vouchers']) {
				yield* session.click(button(name));
				yield* session.settled;
			}
			expect(pinnedIn(session)).toEqual([...FIRST, 'Keys', 'Vouchers']);
			for (const duration of ['5 seconds', '2 seconds', '250 millis'] as const)
				yield* session.wait(duration);
			isAway = false;
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(server.pins[OFFICE]).toEqual([...FIRST, 'Vouchers']);
			expect(pinnedIn(session)).toEqual([...FIRST, 'Vouchers']);
			expect(alertsIn(session)).toEqual([
				'The server did not confirm a change to your pins. The menu shows what it has.'
			]);
		})
	));

test('a pin and its removal arrive in the order of the clicks', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith({ [OFFICE]: ['Rooms'] });
			const { arrange, pulse } = deskIn(OFFICE, server);
			const slow = [1000, 0];
			const session = yield* opens(server, {
				source: {
					arrange: (...step) => Effect.andThen(Effect.sleep(slow.shift() ?? 0), arrange(...step)),
					pulse
				}
			});
			yield* openAll(session);
			for (const pins of [['Rooms', 'Keys'], ['Rooms']]) {
				yield* session.click(button('Pin Keys'));
				yield* session.settled;
				expect(pinnedIn(session)).toEqual(pins);
			}
			yield* session.wait('1 second');
			yield* session.answered;
			expect(server.pins[OFFICE]).toEqual(['Rooms']);
			expect(pinnedIn(session)).toEqual(['Rooms']);
		})
	));

const late = (server: Kept, answer: number) => {
	const { arrange, pulse } = deskIn(OFFICE, server);
	return {
		arrange: (...step: Parameters<typeof arrange>) =>
			Effect.andThen(Effect.sleep(answer), arrange(...step)),
		pulse
	};
};

test('quick moves end in the order that the person made, however slow the server is', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith();
			const session = yield* opens(server, { source: late(server, 1000) });
			for (const name of ['Parcels', 'Parcels', 'People', 'People', 'Parcels'])
				yield* session.keydown(pinOf(name), 'ArrowUp', { alt: true });
			yield* session.settled;
			const moved = ['Rooms', 'Bookings', 'Parcels', 'People', 'Repairs'];
			expect(pinnedIn(session)).toEqual(moved);
			for (let second = 0; second < 6; second += 1) yield* session.wait('1 second');
			yield* session.answered;
			expect(server.pins[OFFICE]).toEqual(moved);
			expect(pinnedIn(session)).toEqual(moved);
		})
	));

test('a pin whose answer got lost stays out when the person took it out on another device', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith();
			const { arrange, pulse } = deskIn(OFFICE, server);
			const store = yield* freshStore;
			const lost = yield* opens(server, {
				store,
				source: { arrange: (...step) => Effect.andThen(arrange(...step), Effect.never), pulse }
			});
			yield* lost.click(ALL);
			yield* lost.settled;
			yield* lost.click(button('Pin Keys'));
			yield* lost.settled;
			expect(server.pins[OFFICE]).toEqual([...FIRST, 'Keys']);
			const phone = yield* opens(server, { store: yield* freshStore });
			yield* openAll(phone);
			yield* press(phone, 'Pin Keys');
			expect(server.pins[OFFICE]).toEqual(FIRST);
			const again = yield* opens(server, { store });
			yield* again.wait('1 second');
			yield* again.answered;
			expect(server.pins[OFFICE]).toEqual(FIRST);
			expect(pinnedIn(again)).toEqual(FIRST);
			expect(alertsIn(again)).toEqual([]);
		})
	));

test.each(['Rejected', 'Unknown'])(
	'a move that ends as %s says why in the narrowed menu too, and takes its place back',
	(_tag) =>
		run(
			Effect.gen(function* () {
				const server = serverWith();
				const session = yield* opens(server, {
					source: { ...deskIn(OFFICE, server), arrange: () => Effect.fail({ _tag }) }
				});
				yield* press(session, 'Toggle sidebar');
				yield* pressAltUp(session, 'Repairs');
				yield* session.wait('5 seconds');
				yield* session.wait('5 seconds');
				yield* session.answered;
				for (const shape of ['narrow', 'wide']) {
					expect([shape, pinnedIn(session)]).toEqual([shape, FIRST]);
					expect([shape, alertsIn(session)]).toEqual([shape, [expect.stringMatching(/pins/)]]);
					yield* session
						.expect(Locator.text('Repairs, number 2 of 5', { exact: false }))
						.toBeAbsent();
					yield* press(session, 'Toggle sidebar');
				}
			})
		)
);

test('two entries with one title both stand in the narrowed menu, in the short one too', () =>
	run(
		Effect.gen(function* () {
			const twins = ['Repairs/list/DueThisWeek', 'Cleanings/list/CleaningsDue'];
			const house = { twins: true };
			const long = yield* opens(serverWith({ [OFFICE]: twins }), { house });
			yield* press(long, 'Toggle sidebar');
			expect(pinnedIn(long)).toEqual(['Due this week', 'Due this week']);
			const short = yield* opens(serverWith(), {
				groups: { Spaces: ['Rooms', 'Desks'], Upkeep: ['Desks twin'] }
			});
			yield* press(short, 'Toggle sidebar');
			const links = Locator.inside(MENU, HtmlLocator.role('link'));
			expect(short.root.all(links).map(Locator.textOf)).toEqual([
				'Rooms',
				'Desks',
				'Floor plan',
				'Desks'
			]);
		})
	));

test('of 32 resources that a project pins, a person starts with 30 and takes one out', () =>
	run(
		Effect.gen(function* () {
			const pinned = Object.values(WHOLE).join(', ').split(', ').slice(0, 32);
			const server = serverWith();
			const session = yield* opens(server, { house: { pinned } });
			expect(pinnedIn(session)).toEqual(pinned.slice(0, 30));
			yield* openAll(session);
			yield* press(session, 'Pin Rooms');
			expect(pinnedIn(session)).toEqual(pinned.slice(1, 30));
			expect(server.pins[OFFICE]).toHaveLength(29);
			expect(alertsIn(session)).toEqual([]);
		})
	));

test('at 30 pins a new one takes the place of a name that no list has, and a hidden pin stays', () =>
	run(
		Effect.gen(function* () {
			const there = [WHOLE.Spaces, WHOLE.Access, WHOLE.Coins].join(', ').split(', ').map(nameOf);
			const gone = Array.from({ length: 27 - there.length }, (_, index) => `Gone${index}`);
			const lens = 'Repairs/list/GoneToo';
			const server = serverWith({ [RECEPTION]: ['AuditLog', ...there, ...gone, lens] });
			const session = yield* opens(server, { person: RECEPTION });
			yield* openAll(session);
			yield* press(session, 'Pin Drinks');
			expect(server.pins[RECEPTION]).toHaveLength(30);
			expect(server.pins[RECEPTION]).toEqual(expect.arrayContaining([...gone, lens]));
			yield* press(session, 'Pin Stock');
			expect(server.pins[RECEPTION]).toHaveLength(30);
			expect(server.pins[RECEPTION]).toEqual(
				expect.arrayContaining(['AuditLog', ...there, 'Drinks', 'Stock', ...gone.slice(1), lens])
			);
			expect(pinnedIn(session).slice(-2)).toEqual(['Drinks', 'Stock']);
			expect(alertsIn(session)).toEqual([]);
			server.pins[RECEPTION] = Object.values(WHOLE)
				.join(', ')
				.split(', ')
				.map(nameOf)
				.filter((name) => name !== 'Drinks')
				.slice(0, 30);
			yield* session.wait('30 seconds');
			yield* session.answered;
			yield* press(session, 'Pin Drinks');
			expect(pinnedIn(session)).not.toContain('Drinks');
			expect(alertsIn(session)).toEqual(['A menu holds at most 30 pins. Remove one first.']);
		})
	));

test('at 30 pins two quick pins take the places of two names that no list has', () =>
	run(
		Effect.gen(function* () {
			const there = [WHOLE.Spaces, WHOLE.Access, WHOLE.Coins].join(', ').split(', ').map(nameOf);
			const gone = Array.from({ length: 30 - there.length }, (_, index) => `Gone${index}`);
			const server = serverWith({ [OFFICE]: [...there, ...gone] });
			const session = yield* opens(server, { source: late(server, 250) });
			yield* openAll(session);
			for (const name of ['Pin Drinks', 'Pin Stock']) yield* session.click(button(name));
			for (let second = 0; second < 4; second += 1) yield* session.wait('1 second');
			yield* session.answered;
			expect(server.pins[OFFICE]).toEqual([...there, ...gone.slice(2), 'Drinks', 'Stock']);
			expect(alertsIn(session)).toEqual([]);
		})
	));

test('a list that leaves the menu gives its place to a new pin', () =>
	run(
		Effect.gen(function* () {
			const there = [WHOLE.Spaces, WHOLE.Access, WHOLE.Coins].join(', ').split(', ').map(nameOf);
			const outOfMenu = WHOLE.Bookings.split(', ').slice(0, 30 - there.length);
			const pins = [...there, ...outOfMenu.map(nameOf)];
			expect(pins).toHaveLength(30);
			const server = serverWith({ [OFFICE]: pins });
			const session = yield* opens(server, { house: { outOfMenu } });
			yield* openAll(session);
			yield* press(session, 'Pin Drinks');
			expect(pinnedIn(session)).toContain('Drinks');
			expect(server.pins[OFFICE]).toHaveLength(30);
			expect(server.pins[OFFICE]).toEqual([...there, ...outOfMenu.slice(1).map(nameOf), 'Drinks']);
			expect(alertsIn(session)).toEqual([]);
		})
	));

test('a person closes the message about a refused pin', () =>
	run(
		Effect.gen(function* () {
			const server = serverWith();
			const store = yield* freshStore;
			const source = {
				...deskIn(OFFICE, server),
				arrange: () => Effect.fail({ _tag: 'Rejected' })
			};
			const session = yield* opens(server, { store, source });
			yield* pressAltUp(session, 'Repairs');
			expect(alertsIn(session)).toHaveLength(1);
			yield* press(session, 'Close the message');
			expect(alertsIn(session)).toEqual([]);
			yield* pressAltUp(session, 'Repairs');
			expect(alertsIn(session)).toHaveLength(1);
			const reloaded = yield* opens(server, { store });
			expect(alertsIn(reloaded)).toEqual([]);
		})
	));

test('the search shows nothing that was opened when the menu was longer, and no name that is gone', () =>
	run(
		Effect.gen(function* () {
			const store = yield* freshStore;
			const last = ['GoneA', 'GoneB', 'GoneC', 'GoneD', 'Vouchers', 'Keys'];
			yield* store.set(`${OFFICE}/recent`, JSON.stringify({ last, list: last }));
			const long = yield* opens(serverWith(), { store, measured: true });
			yield* press(long, 'Search everything');
			expect(optionsIn(long, 'Recently opened')).toEqual([
				expect.stringMatching(/^Vouchers/),
				expect.stringMatching(/^Keys/)
			]);
			const short = yield* opens(serverWith(), {
				store,
				measured: true,
				groups: { Spaces: ['Rooms', 'Vouchers', 'Keys'] }
			});
			yield* press(short, 'Search everything');
			expect(optionsIn(short, 'Recently opened')).toEqual([]);
			expect(optionsIn(short, 'Pages')).toContainEqual(expect.stringMatching(/^Vouchers/));
		})
	));

test('a broken time in the browser hides no pins', () =>
	run(
		Effect.gen(function* () {
			for (const at of ['"soon"', 'null', '1e999']) {
				const store = yield* freshStore;
				yield* store.set(`${OFFICE}/pins`, `{"at":${at}}`);
				const session = yield* opens(serverWith({ [OFFICE]: ['Vouchers'] }), { store });
				expect(pinnedIn(session)).toEqual(['Vouchers']);
			}
		})
	));
