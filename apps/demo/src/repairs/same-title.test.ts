import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { Rooms } from '../rooms/Rooms.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Repairs } from './Repairs.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [north, south] = set.rooms as [(typeof set.rooms)[number], (typeof set.rooms)[number]];
const [repair] = set.repairs as [(typeof set.repairs)[number]];
const repairs = [
	['r1', 'Door', north.id],
	['r2', 'Lamp', north.id],
	['r3', 'Lamp', south.id]
].map(([id = '', title = '', roomId = '']) => ({ ...repair, id, title, roomId, archived: false }));
const few = { ...set, bookings: [], repairs };

const { subtitle, list, detail } = Repairs;
const { access } = Rooms;
const setRepairs = (changes: object) =>
	Object.assign(Object.getPrototypeOf(Repairs), { subtitle, list, detail, ...changes });
const setRooms = (changes: object) => Object.assign(Object.getPrototypeOf(Rooms), changes);
afterEach(() => {
	setRepairs({});
	setRooms({ access });
});

const open = Effect.fn(function* (url: string) {
	setRepairs({ subtitle: 'roomId', list: ['title', 'cost'], detail: ['title', 'cost'] });
	const demo = yield* startDemo(few);
	const session = yield* visit(demo.url, { url, measured: true });
	yield* session.answered;
	return session;
});
type Session = Effect.Success<ReturnType<typeof open>>;

const press = (session: Session, at: Locator.Locator) =>
	Effect.andThen(session.click(at), session.answered);
const named = (session: Session) =>
	session.root
		.all(Locator.inside(Locator.tag('tbody'), Locator.tag('a')))
		.map(Locator.textOf)
		.sort();
const asked = Effect.fn(function* (session: Session) {
	yield* press(session, HtmlLocator.role('checkbox', { name: 'Select all rows' }));
	yield* press(session, button('Actions for 3 selected repairs'));
	yield* press(session, HtmlLocator.role('menuitem', { name: 'Archive 3 repairs' }));
	return session.root.all(surface).map(Locator.textOf).join();
});

test('a list, a page and the question before a run tell equal titles apart by a related record', () =>
	Effect.gen(function* () {
		const session = yield* open('/repairs');
		expect(named(session)).toEqual(
			[`Door${north.name}`, `Lamp${north.name}`, `Lamp${south.name}`].sort()
		);
		const question = yield* asked(session);
		expect(question).toContain(`Lamp (${north.name})`);
		expect(question).toContain(`Lamp (${south.name})`);
		expect(question).not.toContain('Door (');

		const page = yield* open('/repairs/r3');
		yield* page.expect(Locator.inside(Locator.tag('main'), Locator.text(south.name))).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a person who may not see the related record reads the titles alone', () =>
	Effect.gen(function* () {
		setRooms({ access: { ...access, name: { hidden: () => true } } });
		const session = yield* open('/repairs');
		expect(named(session)).toEqual(['Door', 'Lamp', 'Lamp']);
		const question = yield* asked(session);
		expect(question).toContain('Lamp');
		expect(question).not.toMatch(/Lamp \(/);
		for (const room of [north, south]) expect(question).not.toContain(room.name);
	}).pipe(Effect.scoped, Effect.runPromise));
