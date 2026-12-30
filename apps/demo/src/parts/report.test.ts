import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const PRICE = 48.17;
const PACK = 7391;
const [first] = set.parts as [(typeof set.parts)[number]];
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [],
	parts: ['Anchor', '=Bracket', 'Clamp'].map((name, index) => ({
		...first,
		id: `p${index}`,
		name,
		price: PRICE,
		sizes: [{ id: 'small', name: 'Small', price: 12.5, pack: PACK }],
		internal: false
	}))
};
const RECEPTION = '10';
const OFFICE = '1';
const OTHER = '2';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Demo = Effect.Success<ReturnType<typeof startDemo>>;
type Session = Effect.Success<ReturnType<typeof visit>>;
const row = Locator.attr('data-slot', 'run');
const rowsOf = (session: Session) => session.root.all(row).map(Locator.textOf);
const press = (session: Session, target: Parameters<Session['click']>[0]) =>
	Effect.andThen(session.click(target), session.answered);
const askFor = Effect.fnUntraced(function* (session: Session) {
	yield* session.answered;
	yield* press(session, button('Actions'));
	yield* press(session, HtmlLocator.role('menuitem', { name: 'Write parts report' }));
});
const start = Locator.inside(surface, button('Write report'));
const eventually = (session: Session, text: string) =>
	Effect.gen(function* () {
		const isThere = () => rowsOf(session).some((each) => each.includes(text));
		for (let left = 60; left > 0 && !isThere(); left -= 1) {
			yield* Effect.sleep('100 millis');
			yield* session.wait('2 seconds');
			yield* session.answered;
		}
		expect(rowsOf(session)).toEqual([expect.stringContaining(text)]);
	});

const reportOf = Effect.fnUntraced(function* (demo: Demo, person: string) {
	const client = yield* demo.clientOf(person);
	yield* client.PartsReport({ id: `of-${person}` });
	const result = yield* client.PilasterResult({ id: `of-${person}` }).pipe(
		Effect.repeat({
			while: (made) => made === null,
			times: 100,
			schedule: Schedule.spaced('100 millis')
		})
	);
	if (result?._tag !== 'File') throw new Error('no file');
	const { address, name } = result;
	const found = yield* Effect.promise(() => fetch(new URL(address, demo.url)));
	return { name, text: yield* Effect.promise(() => found.text()) };
});

test('the report of the office has each price, and the one of the reception has none of them', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const office = yield* reportOf(demo, OFFICE);
			const reception = yield* reportOf(demo, RECEPTION);
			expect(office).toEqual({
				name: 'parts.csv',
				text: [
					'"Name","Made in","Price in €","Pieces per pack"',
					`"Anchor","${first.madeIn}","48.17","7391"`,
					`"'=Bracket","${first.madeIn}","48.17","7391"`,
					`"Clamp","${first.madeIn}","48.17","7391"`,
					''
				].join('\r\n')
			});
			expect(reception.text.split('\r\n')).toHaveLength(5);
			expect(reception.text).toContain('Clamp');
			expect(reception.text).not.toContain(String(PRICE));
			expect(reception.text).not.toContain(String(PACK));
		})
	));

test('a person writes the report from the list, watches it count and has its file in the panel', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* visit(demo.url, { url: '/parts', measured: true });
			yield* askFor(session);
			yield* press(session, start);
			yield* session.expect(start).toBeAbsent();
			yield* eventually(session, ' of 3');
			yield* session
				.expect(HtmlLocator.role('progressbar', { name: 'Write parts report' }))
				.toExist();
			yield* eventually(session, 'parts.csv');
			yield* session.expect(Locator.inside(row, button('Download parts.csv'))).toExist();
			expect(rowsOf(session)[0]).toMatch(/parts\.csv \d+ BDownload$/);
		})
	));

test('the file leaves the panel when the person loses the right to the report', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			yield* reportOf(demo, RECEPTION);
			const session = yield* visit(demo.url, { url: '/', person: RECEPTION, measured: true });
			yield* session.answered;
			yield* press(session, button('Your actions, File ready'));
			yield* session.expect(Locator.inside(row, button('Download parts.csv'))).toExist();
			yield* demo.makeMember(RECEPTION);
			yield* Effect.andThen(session.wait('30 seconds'), session.answered);
			expect(rowsOf(session)).toEqual([
				expect.stringMatching(/You may no longer open this result\.$/)
			]);
		})
	));

test('a report that the server refuses has not started, and the dialog says why', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* visit(demo.url, { url: '/parts', person: OTHER });
			yield* askFor(session);
			yield* demo.makeMember(OTHER);
			yield* press(session, start);
			yield* session
				.expect(Locator.inside(surface, HtmlLocator.role('alert')))
				.toHaveText('Nothing has startedYou do not have the right to do this.');
			yield* session.expect(row).toBeAbsent();
		})
	));
