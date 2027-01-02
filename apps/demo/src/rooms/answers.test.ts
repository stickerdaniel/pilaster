import { createHash } from 'node:crypto';
import { Story } from '@alchemy.run/domain/Story';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { RecordStore } from '#repo/source-domain';
import { startPostgres } from '#repo/source-domain/testing/postgres';
import { CurrentPerson } from '../acting.ts';
import { CalendarLinkMade, CalendarLinks, LinkRoom, linksOfRoom } from '../calendar-link.ts';
import { Demo, DemoHandlers } from '../demo.ts';
import { FilesLive } from '../files.ts';
import { generateRecords } from '../testing/records.ts';
import { RoomAdded, RoomRecord } from '../room.ts';
import { Tables } from '../tables.ts';
import { MemorySecrets } from '../vault.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set, manifest } = Effect.runSync(generateRecords());
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const room = few.rooms.find(({ id }) => id === manifest.R6.roomId) as (typeof few.rooms)[number];
const PAGE = `/rooms/${room.id}`;
const CARETAKER = '26';

const hashOf = (key: string) => createHash('sha256').update(key).digest('hex');

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const inBox = (locator: Parameters<typeof Locator.inside>[1]) => Locator.inside(surface, locator);
const value = inBox(Locator.tag('dd'));
const calendar = Locator.inside(
	HtmlLocator.role('group', { name: 'Actions' }),
	button('Calendar link')
);
const addressIn = (session: Session) =>
	Effect.gen(function* () {
		yield* session.expect(value).toExist();
		return session.root.all(value).map(Locator.textOf)[0] ?? '';
	});
const keyIn = (address: string) => /\/([\w-]{32})\.ics$/.exec(address)?.[1] ?? '';

const close = inBox(Locator.and(button('Close'), Locator.text('Close')));

const link = Effect.fn(function* (session: Session) {
	yield* session.click(calendar);
	yield* session.click(inBox(button('Make the link')));
	yield* session.answered;
	return yield* addressIn(session);
});

test('R6: the calendar link of a room stands in the dialog that asked for it, and closes', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(set);
			const session = yield* visit(url, { url: PAGE });
			yield* session.answered;
			yield* session.click(calendar);
			yield* session.expect(inBox(Locator.text(`Calendar link of ${room.name}`))).toExist();
			yield* session.click(inBox(button('Make the link')));
			yield* session.answered;
			yield* session.expect(surface).toHaveCount(1);
			yield* session.expect(inBox(Locator.tag('dt'))).toHaveText('Address');
			const address = yield* addressIn(session);
			expect(address).toMatch(/^https:\/\/northwharf\.example\/calendar\/rooms\/[\w-]{32}\.ics$/);
			yield* session.expect(inBox(button('Copy address'))).toExist();
			yield* session.expect(inBox(button('Make the link'))).toBeAbsent();
			yield* session.expect(Locator.attr('data-slot', 'toast')).toBeAbsent();
			yield* session.click(close);
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe(PAGE);
		})
	));

test.each([
	['the page of the room', PAGE, 'RoomDetails', calendar],
	[
		'the list of rooms',
		'/rooms',
		'RoomPage',
		HtmlLocator.role('menuitem', { name: 'Calendar link' })
	]
])('%s is read again while the answer stays open', (_, url, read, action) =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* visit(demo.url, { url });
			yield* session.answered;
			if (url !== PAGE) yield* session.click(button(`Actions for ${room.name}`));
			yield* session.click(action);
			yield* demo.client.ChangeRoom({ roomId: room.id, changes: { capacity: 444 } });
			yield* session.expect(Locator.text('444', { exact: false })).toBeAbsent();
			session.inputs(read);
			yield* session.click(inBox(button('Make the link')));
			yield* session.answered;
			expect(session.inputs(read)).not.toEqual([]);
			yield* session.expect(Locator.text('444')).toExist();
			expect(keyIn(yield* addressIn(session))).not.toBe('');
		})
	)
);

test('each run has a new key, and the server is sent its hash alone', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: PAGE });
			yield* session.answered;
			const sent = Effect.fn(function* () {
				const key = keyIn(yield* link(session));
				const [input] = session.inputs('LinkRoom');
				yield* session.click(close);
				yield* session.answered;
				return { key, input };
			});
			const runs = [yield* sent(), yield* sent()];
			expect(new Set(runs.map(({ key }) => key)).size).toBe(2);
			expect(runs.map(({ input }) => input)).toEqual(
				runs.map(({ key }) => ({
					roomId: room.id,
					keyHash: hashOf(key)
				}))
			);
		})
	));

test('a run stores the hash of the key and answers without the key', () => {
	const story = Story.make(Demo, {
		layer: DemoHandlers.pipe(
			Layer.provide(Layer.mergeAll(Tables.layer, FilesLive)),
			Layer.provide([RecordStore.layerMemory, MemorySecrets])
		)
	});
	const by = { id: '1', name: 'Ada' };
	const keyHash = hashOf('a key');
	return Effect.runPromise(
		story(
			Story.given(RoomRecord.ref(room.id), new RoomAdded({ room, by })),
			Story.provide(CurrentPerson, { ...by, role: 'office', teamIds: [] }),
			Story.when(new LinkRoom({ roomId: room.id, keyHash })),
			Story.then(CalendarLinks.ref(linksOfRoom(room.id)), new CalendarLinkMade({ keyHash, by })),
			Story.replied({ feed: 'https://northwharf.example/calendar/rooms' }),
			Story.state(CalendarLinks.ref(linksOfRoom(room.id)), [keyHash])
		)
	);
});

test('after a cut connection the same answer comes for the same command, and to nobody else', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* visit(demo.url, { url: PAGE });
			yield* session.answered;
			yield* demo.dropReplyTo('LinkRoom');
			yield* session.click(calendar);
			yield* session.click(inBox(button('Make the link')));
			yield* session.progressed;
			yield* session.expect(value).toBeAbsent();
			yield* session.wait('1 second');
			yield* session.answered;
			const key = keyIn(yield* addressIn(session));
			const [commandId, ...resent] = session.commandIds('LinkRoom');
			expect(resent).toEqual([commandId]);
			const [input, again] = session.inputs('LinkRoom');
			expect(again).toEqual(input);
			expect(input?.['keyHash']).toBe(hashOf(key));

			const other = yield* demo.clientOf('2');
			const repeated = { roomId: room.id, keyHash: hashOf(key) };
			const { reply } = yield* other.LinkRoom(repeated, { commandId: commandId ?? '' });
			expect(reply).toEqual({ feed: 'https://northwharf.example/calendar/rooms' });
			expect(demo.traffic.filter(({ asked }) => asked.includes('"LinkRoom"'))).toHaveLength(3);
			expect(JSON.stringify(demo.traffic)).not.toContain(key);
		})
	));

test('the key is in no table, no request and no response, whatever is read afterwards', () =>
	run(
		Effect.gen(function* () {
			const { client, store } = yield* Effect.flatMap(
				startPostgres,
				(server) => server.emptyDatabase
			);
			const demo = yield* startDemo(few, store);
			const session = yield* visit(demo.url, { url: PAGE });
			yield* session.answered;
			const key = keyIn(yield* link(session));
			expect(key).not.toBe('');
			yield* session.click(close);
			yield* session.streamed;
			for (const url of ['/rooms', PAGE, `${PAGE}/edit`, '/bookings']) {
				const later = yield* visit(demo.url, { url });
				yield* later.answered;
				yield* later.streamed;
			}

			const tables = yield* Effect.gen(function* () {
				const sql = yield* SqlClient;
				const names = yield* sql<{ readonly name: string }>`
					SELECT table_name AS name FROM information_schema.tables
					WHERE table_schema = current_schema()`;
				return yield* Effect.forEach(names, ({ name }) =>
					Effect.map(sql`SELECT * FROM ${sql(name)}`, (rows) => ({ name, rows }))
				);
			}).pipe(Effect.provide(client));
			const stored = JSON.stringify(tables);
			expect(stored).toContain(room.name);
			expect(stored).not.toContain(key);

			const spoken = JSON.stringify(demo.traffic);
			expect(spoken).toContain('.watch');
			expect(spoken).toContain(hashOf(key));
			expect(spoken).not.toContain(key);
		})
	));

test('the list of rooms gives one link for every room, without a record', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/rooms' });
			yield* session.answered;
			yield* session.click(button('Actions'));
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Calendar link' }));
			yield* session
				.expect(
					inBox(
						Locator.text(
							'Anyone with the link will see the bookings of every room, without signing in.'
						)
					)
				)
				.toExist();
			yield* session.click(inBox(button('Make the link')));
			yield* session.answered;
			yield* session.expect(inBox(Locator.text('Calendar link of all rooms'))).toExist();
			const address = yield* addressIn(session);
			expect(address).toMatch(/^https:\/\/northwharf\.example\/calendar\/all\/[\w-]{32}\.ics$/);
			expect(session.inputs('LinkEveryRoom')).toEqual([{ keyHash: hashOf(keyIn(address)) }]);
		})
	));

test('a person who may not open bookings is offered no calendar link, and the server refuses it', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/rooms', person: CARETAKER });
			yield* session.answered;
			expect(session.rows()).toHaveLength(25);
			yield* session.expect(button('Actions')).toBeAbsent();
			yield* session.click(button(`Actions for ${room.name}`));
			yield* session.answered;
			const location = set.locations.find(({ id }) => id === room.locationId);
			expect(session.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf)).toEqual([
				'Room on the website (opens in a new tab)',
				`Only ${location?.name} (${location?.slug})`
			]);
			yield* session.follow(PAGE);
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText(room.name);
			yield* session.expect(calendar).toBeAbsent();

			const caretaker = yield* clientOf(CARETAKER);
			const keyHash = hashOf('a key');
			const refused = [
				yield* Effect.flip(caretaker.LinkRoom({ roomId: room.id, keyHash })),
				yield* Effect.flip(caretaker.LinkEveryRoom({ keyHash }))
			];
			expect(refused).toMatchObject([{ _tag: 'NotAllowed' }, { _tag: 'NotAllowed' }]);
		})
	));

test('an answer with several values gives each its own button to copy it', () =>
	run(
		Effect.gen(function* () {
			const action = Rooms.actions.find(({ actionName }) => actionName === 'LinkCalendar');
			const before = action?.answer;
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => void Object.assign(action ?? {}, { answer: before }))
			);
			const values = { Address: 'https://northwharf.example/a.ics', Password: 'amber' };
			Object.assign(action ?? {}, { answer: () => ({ title: 'Two values', values }) });
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: PAGE });
			yield* session.answered;
			yield* link(session);
			yield* session.expect(inBox(Locator.text('Two values'))).toExist();
			expect(session.root.all(value).map(Locator.textOf)).toEqual(Object.values(values));
			for (const name of ['Copy address', 'Copy password'])
				yield* session.expect(inBox(button(name))).toHaveCount(1);
		})
	));

test('the links of a room and of the list are anchors that open a new tab without an opener', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/rooms' });
			yield* session.answered;
			const leads = Effect.fn(function* (link: Locator.Locator, href: string) {
				yield* session.expect(link).toHaveAttribute('href', href);
				yield* session.expect(link).toHaveAttribute('target', '_blank');
				yield* session.expect(link).toHaveAttribute('rel', 'noopener noreferrer');
			});
			const anchor = (locator: Locator.Locator) => Locator.and(Locator.tag('a'), locator);
			const every = HtmlLocator.role('link', { name: 'Website (opens in a new tab)' });
			const one = 'Room on the website (opens in a new tab)';
			const target = `https://northwharf.example/rooms/${room.id}`;
			yield* leads(anchor(every), 'https://northwharf.example/rooms');
			yield* session.click(button(`Actions for ${room.name}`));
			yield* leads(anchor(HtmlLocator.role('menuitem', { name: one })), target);
			yield* session.follow(PAGE);
			yield* session.answered;
			const box = HtmlLocator.role('group', { name: 'Actions' });
			yield* leads(anchor(Locator.inside(box, HtmlLocator.role('link', { name: one }))), target);
			expect(session.inputs('LinkRoom')).toEqual([]);
		})
	));
