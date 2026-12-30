import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { Parts } from './Parts.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.parts as [(typeof set.parts)[number]];
const RECEPTION = '10';
const partsOf = (count: number, unpriced: readonly number[] = []) => ({
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [],
	parts: Array.from({ length: count }, (_, index) => ({
		...first,
		id: `p${index}`,
		name: `Part ${String(index).padStart(4, '0')}`,
		price: unpriced.includes(index) ? null : 5,
		internal: true
	}))
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<Session['click']>[0];

interface Counts {
	readonly definition: { readonly input: Readonly<Record<string, unknown>> };
}

const SHOW = 'Show to everybody';
const item = (name: string) => HtmlLocator.role('menuitem', { name });
const messagesIn = (session: Session) =>
	session.root.all(Locator.attr('data-slot', 'toast')).map(Locator.textOf);
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const opened = Effect.fn(function* (url: string, path: string, person = '1') {
	const session = yield* visit(url, { url: path, person });
	yield* session.answered;
	return session;
});
const pick = Effect.fn(function* (session: Session, name: string) {
	yield* session.click(button(`Actions for ${name}`));
	yield* session.click(item(SHOW));
	yield* session.settled;
});
const historyOf = (client: Effect.Success<ReturnType<typeof startDemo>>['client'], id: string) =>
	Effect.map(client.PartDetails({ id }), (found) => found?.history.length);

test('the button stays pressed until the answer, and the message says what happened', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(1));
			const session = yield* opened(url, '/parts/p0');
			const pressed = Locator.and(
				Locator.and(button(SHOW), Locator.attr('aria-busy', 'true')),
				Locator.attr('aria-disabled', 'true')
			);
			yield* session.hold(['ShowPart']);
			yield* session.expect(pressed).toBeAbsent();
			yield* session.click(button(SHOW));
			yield* session.settled;
			yield* session.expect(pressed).toExist();
			yield* session.expect(surface).toBeAbsent();
			yield* session.answered;
			expect(messagesIn(session)).toEqual(['Part 0000 is shown to everybody']);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(button(SHOW)).toBeAbsent();
		})
	));

test('the same action picked twice in a row before the answer is one command', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(partsOf(2));
			const session = yield* opened(url, '/parts');
			yield* session.hold(['ShowPart']);
			yield* pick(session, 'Part 0000');
			yield* pick(session, 'Part 0000');
			yield* session.answered;
			expect(session.commandIds('ShowPart')).toHaveLength(1);
			expect(messagesIn(session)).toEqual(['Part 0000 is shown to everybody']);
			expect(yield* historyOf(client, 'p0')).toBe(2);
		})
	));

test('two rows run beside each other, and each has its own message', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(3));
			const session = yield* opened(url, '/parts');
			yield* session.hold(['ShowPart']);
			yield* pick(session, 'Part 0000');
			yield* pick(session, 'Part 0001');
			yield* session.answered;
			expect(session.inputs('ShowPart')).toEqual([{ id: 'p0' }, { id: 'p1' }]);
			expect(messagesIn(session).toSorted()).toEqual([
				'Part 0000 is shown to everybody',
				'Part 0001 is shown to everybody'
			]);
		})
	));

test('a command whose answer got lost is sent again as the same one, and happens once', () =>
	run(
		Effect.gen(function* () {
			const { url, client, dropReplyTo } = yield* startDemo(partsOf(1));
			const session = yield* opened(url, '/parts');
			yield* dropReplyTo('ShowPart');
			yield* pick(session, 'Part 0000');
			yield* session.progressed;
			yield* session.wait('1 second');
			yield* session.answered;
			const [id, ...resent] = session.commandIds('ShowPart');
			expect(resent).toEqual([id]);
			expect(messagesIn(session)).toEqual(['Part 0000 is shown to everybody']);
			expect(yield* historyOf(client, 'p0')).toBe(2);
		})
	));

test('without a connection the message offers to try again, and so does the action itself, as the same command', () =>
	run(
		Effect.gen(function* () {
			const { url, client, cut, restore } = yield* startDemo(partsOf(2));
			const session = yield* opened(url, '/parts');
			const waited = Effect.gen(function* () {
				for (let left = 11; left > 0; left -= 1) yield* session.wait('5 seconds');
			});
			yield* cut;
			yield* pick(session, 'Part 0000');
			yield* waited;
			const lost =
				'No answer from the serverShow to everybody Part 0000. It may or may not be saved. You can safely send it again, it will count once.Try again';
			expect(messagesIn(session)).toEqual([lost]);
			yield* session.expect(surface).toBeAbsent();
			yield* session.click(button('Try again'));
			yield* waited;
			expect(messagesIn(session)).toEqual([lost]);
			yield* restore;
			yield* pick(session, 'Part 0000');
			yield* session.answered;
			expect(messagesIn(session)).toEqual(['Part 0000 is shown to everybody']);
			expect(new Set(session.commandIds('ShowPart')).size).toBe(1);
			expect(yield* historyOf(client, 'p0')).toBe(2);
		})
	));

test('the answer arrives on the page that the person went to meanwhile', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(1));
			const session = yield* opened(url, '/parts/p0');
			yield* session.hold(['ShowPart']);
			yield* session.click(button(SHOW));
			yield* session.follow('/rooms');
			yield* session.expect(HtmlLocator.role('heading', { name: 'Rooms' })).toExist();
			yield* session.answered;
			expect(messagesIn(session)).toEqual(['Part 0000 is shown to everybody']);
			yield* session.expect(HtmlLocator.role('heading', { name: 'Rooms' })).toExist();
		})
	));

test('a refusal says its reason in a dialog, also when the part has left the list, and leaves it as it was', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(partsOf(2, [0]));
			const session = yield* opened(url, '/parts?internal=true');
			const alert = Locator.inside(surface, HtmlLocator.role('alert'));
			yield* pick(session, 'Part 0000');
			yield* session.answered;
			yield* session
				.expect(alert)
				.toHaveText('Part 0000 is not shown to everybodyIt has no price yet.');
			expect(messagesIn(session)).toEqual([]);
			const found = yield* client.PartDetails({ id: 'p0' });
			expect(found?.record.internal).toBe(true);
			expect(session.rows()).toHaveLength(2);
			yield* press(session, Locator.and(button('Close'), Locator.text('Close')));

			yield* session.click(button('Actions for Part 0001'));
			yield* client.ShowPart({ id: 'p1' });
			yield* press(session, item(SHOW));
			yield* session.expect(alert).toExist();
			yield* session
				.expect(Locator.inside(alert, Locator.text('Everybody sees it already.')))
				.toExist();
		})
	));

test('a late refusal takes the place of its message, also on the page that the person went to meanwhile', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(1, [0]));
			const session = yield* opened(url, '/parts/p0');
			yield* session.hold(['ShowPart']);
			yield* session.click(button(SHOW));
			yield* session.wait('2 seconds');
			expect(messagesIn(session)).toEqual([
				'No answer yetShow to everybody Part 0000. Sending it again.Try again'
			]);
			yield* session.follow('/rooms');
			yield* session.answered;
			const shown = Locator.attr('data-slot', 'toast');
			const leaving = Locator.and(shown, Locator.attr('data-ending-style', ''));
			yield* session.expect(shown).toHaveCount(1);
			yield* session.expect(leaving).toHaveCount(1);
			yield* session
				.expect(Locator.inside(surface, HtmlLocator.role('alert')))
				.toHaveText('Part 0000 is not shown to everybodyIt has no price yet.');
		})
	));

test('a person without the right is not offered the action', () =>
	run(
		Effect.gen(function* () {
			const demo = partsOf(1);
			const parts = demo.parts.map((part) => ({ ...part, internal: false }));
			const { url, clientOf } = yield* startDemo({ ...demo, parts });
			const session = yield* opened(url, '/parts', RECEPTION);
			yield* session.click(button('Actions for Part 0000'));
			yield* session.expect(item('Edit')).toExist();
			yield* session.expect(item(SHOW)).toBeAbsent();
			yield* session.expect(HtmlLocator.role('checkbox')).toBeAbsent();
			const reception = yield* clientOf(RECEPTION);
			expect((yield* Effect.exit(reception.ShowPart({ id: 'p0' })))._tag).toBe('Failure');
		})
	));

const headBox = HtmlLocator.role('checkbox', { name: 'Select all rows' });
const act = Effect.fn(function* (session: Session, count: string) {
	yield* session.click(button(`Actions for ${count} selected parts`));
	yield* press(session, item(`Show ${count} parts to everybody`));
});

const nameOf = (part: number) => `Part ${String(part).padStart(4, '0')}`;
const partBox = (part: number) => HtmlLocator.role('checkbox', { name: `Select ${nameOf(part)}` });
const INTERNAL = '/parts?internal=true&page_size=100&sort=name.asc';
const allBut = Effect.fn(function* (session: Session, count: number) {
	yield* press(session, headBox);
	yield* session.click(partBox(0));
	yield* session.clickWithShift(partBox(count - 1));
	yield* session.answered;
});
const shownBySomebodyElse = Effect.fn(function* (
	session: Session,
	client: Effect.Success<ReturnType<typeof startDemo>>['client'],
	count: number
) {
	yield* Effect.forEach(
		Array.from({ length: count }, (_, index) => `p${index}`),
		(id) => client.ShowPart({ id }),
		{ concurrency: 10 }
	);
	yield* session.setVisible(false);
	yield* session.setVisible(true);
	yield* session.answered;
	for (let left = 40; left > 0 && session.root.all(partBox(0)).length > 0; left -= 1) {
		yield* Effect.sleep('250 millis');
		yield* session.wait('2 seconds');
		yield* session.answered;
	}
	yield* session.expect(partBox(0)).toBeAbsent();
});

test('parts that left the list after a person took them out count once, and 130 others ask', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(partsOf(230));
			const session = yield* opened(url, INTERNAL);
			yield* allBut(session, 100);
			yield* session.expect(Locator.text('130 of 230 parts selected')).toExist();
			yield* shownBySomebodyElse(session, client, 100);
			yield* session.expect(Locator.text('130 of 130 parts selected')).toExist();
			yield* session.expect(headBox).toHaveAttribute('aria-checked', 'true');
			yield* act(session, '130');
			yield* session.expect(Locator.inside(surface, Locator.text('130 selected parts'))).toExist();
			expect(session.inputs('ShowPartOnMany')).toEqual([]);
		})
	));

test('the actions stay while a part is ticked, also when more parts than these were taken out', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(partsOf(10));
			const session = yield* opened(url, INTERNAL);
			yield* allBut(session, 6);
			yield* shownBySomebodyElse(session, client, 6);
			yield* session.expect(Locator.text('4 of 4 parts selected')).toExist();
			yield* act(session, '4');
			yield* session.expect(surface).toBeAbsent();
			expect(session.inputs('ShowPartOnMany')).toHaveLength(1);
		})
	));

test('until the server has counted, an action asks when the list has more than 100 parts', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(130));
			const session = yield* opened(url, INTERNAL);
			yield* press(session, headBox);
			yield* session.click(partBox(0));
			yield* session.hold(['PartCount']);
			yield* session.clickWithShift(partBox(39));
			yield* session.progressed;
			yield* session.expect(Locator.text('90 of 130 parts selected')).toExist();
			yield* session.click(button('Actions for 90 selected parts'));
			yield* session.click(item('Show 90 parts to everybody'));
			yield* session.progressed;
			yield* session.expect(Locator.inside(surface, Locator.text('All parts but 40'))).toExist();
			expect(session.inputs('ShowPartOnMany')).toEqual([]);
			yield* session.answered;
			yield* press(session, Locator.inside(surface, button('Cancel')));
			yield* act(session, '90');
			yield* session.expect(surface).toBeAbsent();
			expect(session.inputs('ShowPartOnMany')).toHaveLength(1);
		})
	));

test('a page whose parts are all taken out leaves the names out of the question', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(230));
			const session = yield* opened(url, INTERNAL);
			yield* allBut(session, 100);
			yield* act(session, '130');
			yield* session.expect(Locator.inside(surface, Locator.text('130 selected parts'))).toExist();
			yield* session.expect(Locator.inside(surface, Locator.text('more'))).toBeAbsent();
			expect(
				session.root.all(Locator.inside(surface, Locator.tag('p'))).map(Locator.textOf)
			).toEqual(['130 selected parts']);
		})
	));

test('a list whose own query counts without the parts taken out names no number and asks', () =>
	run(
		Effect.gen(function* () {
			const { reads } = Parts;
			const input = Struct.omit((reads.total as unknown as Counts).definition.input, ['except']);
			const total = Object.create(reads.total, { definition: { value: { input } } }) as object;
			Object.assign(Object.getPrototypeOf(Parts), { reads: { ...reads, total } });
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => Object.assign(Object.getPrototypeOf(Parts), { reads }))
			);
			const { url } = yield* startDemo(partsOf(10));
			const session = yield* opened(url, INTERNAL);
			yield* allBut(session, 2);
			yield* session.expect(Locator.text('All parts but 2')).toExist();
			yield* press(session, button('Actions for all parts but 2'));
			yield* press(session, item('Show parts to everybody'));
			yield* session.expect(Locator.inside(surface, Locator.text('All parts but 2'))).toExist();
			expect(session.inputs('ShowPartOnMany')).toEqual([]);
			yield* press(session, Locator.inside(surface, button('Show parts to everybody')));
			expect(session.inputs('ShowPartOnMany')).toMatchObject([
				{ chosen: { except: ['p0', 'p1'] } }
			]);
		})
	));

test.each([25, 100])('100 ticked parts run at once and 101 ask, with %i on a page', (size) =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(130));
			const session = yield* opened(url, `/parts?page_size=${size}`);
			for (let ticked = 0; ticked < 100; ticked += size) {
				if (ticked > 0) yield* press(session, button('Go to next page'));
				yield* press(session, partBox(ticked));
				yield* session.clickWithShift(partBox(ticked + size - 1));
			}
			yield* press(session, button('Go to next page'));
			yield* press(session, partBox(100));
			yield* act(session, '101');
			yield* session.expect(Locator.inside(surface, Locator.text('101 selected parts'))).toExist();
			expect(session.inputs('ShowPartOnMany')).toEqual([]);
			yield* press(session, Locator.inside(surface, button('Cancel')));
			yield* press(session, partBox(100));
			yield* act(session, '100');
			yield* session.expect(surface).toBeAbsent();
			const [{ chosen } = { chosen: {} }] = session.inputs('ShowPartOnMany');
			expect((chosen as { ids: readonly string[] }).ids).toHaveLength(100);
		})
	)
);

test.each([
	['46', 46, false],
	['1,204', 1204, true]
])('everything that matches, %s parts, runs at once or asks', (count, parts, asks) =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(partsOf(parts));
			const session = yield* opened(url, '/parts');
			yield* press(session, headBox);
			yield* act(session, count);
			const start = Locator.inside(surface, button(`Show ${count} parts to everybody`));
			if (asks) {
				expect(session.inputs('ShowPartOnMany')).toEqual([]);
				yield* press(session, start);
			}
			yield* session.expect(surface).toBeAbsent();
			expect(session.inputs('ShowPartOnMany')).toMatchObject([
				{ chosen: { search: '', filters: {} } }
			]);
		})
	)
);
