import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import type { OwnRun } from '#repo/core/internal';
import { MayChangeRooms } from './acting.ts';
import { generateFixtures } from './fixtures.ts';
import { button, visit } from './testing/app.ts';
import { houseWith, SMALL, WHOLE } from './testing/house.ts';
import { noticesIn, type Sent } from './testing/notices.ts';
import { WORKS } from './testing/run-states.ts';
import { startDemo } from './testing/server.ts';

const OFFICE = '1';
const RECEPTION = '10';
const MINUTE = 60_000;
const NOW = Date.now();

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const notice = (key: string, more: Partial<Sent> = {}): Sent => ({
	key,
	at: NOW - 12 * MINUTE,
	text: `Notice ${key}`,
	...more
});
const many = (count: number) =>
	Array.from({ length: count }, (_, index) => notice(`${index + 1}`, { at: NOW - index }));

type Told = ReturnType<typeof noticesIn>;
const opens = Effect.fn(function* (
	told: Told,
	{
		person = OFFICE,
		groups = WHOLE,
		url = '/rooms'
	}: {
		readonly person?: string;
		readonly groups?: Parameters<typeof houseWith>[0];
		readonly url?: string;
	} = {}
) {
	const pins = { get: () => null, set: () => {}, inputOf: () => undefined, take: () => {} };
	const session = yield* visit('', {
		person,
		url,
		measured: true,
		views: houseWith(groups, told.sourceFor(person, pins)) as never
	});
	yield* session.answered;
	return session;
});
type Session = Effect.Success<ReturnType<typeof opens>>;

const BELL = HtmlLocator.role('button', { name: /^Notices/ });
const PANEL = HtmlLocator.role('dialog', { name: /^Notices/ });
const inPanel = (where: Locator.Locator) => Locator.inside(PANEL, where);
const ROW = inPanel(Locator.tag('li'));
const rowWith = (text: string) =>
	Locator.make(`the notice "${text}"`, (root) =>
		Locator.all(root, ROW).filter((row) => Locator.textOf(row).includes(text))
	);
const inRow = (text: string, where: Locator.Locator) => Locator.inside(rowWith(text), where);

const attrOf = (session: Session, where: Locator.Locator, name: string) =>
	session.root.all(where).map((node) => ('attrs' in node ? String(node.attrs?.[name]) : ''));
const bellIn = (session: Session) => attrOf(session, BELL, 'aria-label')[0];
const pillIn = (session: Session) => session.root.all(BELL).map(Locator.textOf)[0];
const rowsIn = (session: Session) =>
	session.root.all(ROW).map((row) => Locator.textOf(row).replace(/\s+/g, ' ').trim());
const press = Effect.fn(function* (session: Session, where: Locator.Locator) {
	yield* session.click(where);
	yield* session.answered;
});
const opened = Effect.fn(function* (told: Told, options?: Parameters<typeof opens>[1]) {
	const session = yield* opens(told, options);
	yield* press(session, BELL);
	return session;
});

describe('the bell', () => {
	test('a server without notices leaves the menu without a bell', () =>
		run(
			Effect.gen(function* () {
				const session = yield* visit('', { url: '/rooms', views: houseWith(SMALL) as never });
				yield* session.answered;
				yield* session.expect(BELL).toBeAbsent();
			})
		));

	test.each([
		[0, 'Notices', ''],
		[1, 'Notices, 1 unread', '1'],
		[99, 'Notices, 99 unread', '99'],
		[100, 'Notices, more than 99 unread', '99+'],
		[150, 'Notices, more than 99 unread', '99+']
	])('%i unread notices stand on it as "%s"', (count, name, pill) =>
		run(
			Effect.gen(function* () {
				const session = yield* opens(noticesIn(many(count)));
				expect([bellIn(session), pillIn(session)]).toEqual([name, pill]);
			})
		)
	);

	test('a new notice stands on it within 30 seconds', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn([]);
				const session = yield* opens(told);
				told.server.list.push(notice('late'));
				yield* session.wait('30 seconds');
				yield* session.answered;
				expect(bellIn(session)).toBe('Notices, 1 unread');
			})
		));
});

describe('the panel', () => {
	test('it says what happened, when, and where that leads', () =>
		run(
			Effect.gen(function* () {
				const DAY = 24 * 60 * MINUTE;
				const noon = new Date(NOW).setHours(12, 0, 0, 0);
				const session = yield* opened(
					noticesIn([
						notice('lift', {
							text: 'The lift is out of order.',
							opens: { resourceName: 'Repairs', id: 'n 7' }
						}),
						notice('due', {
							at: noon - DAY,
							text: 'Four repairs are due.',
							opens: { resourceName: 'Repairs', lens: 'DueThisWeek' }
						}),
						notice('plan', {
							at: Date.UTC(2025, 11, 23, 12),
							text: 'The kitchen moved.',
							opens: { page: 'FloorPlan' }
						}),
						notice('codes', { at: Date.UTC(2025, 11, 22, 12), text: 'All door codes change.' })
					])
				);
				const times = session.root.all(inPanel(Locator.tag('time'))).map(Locator.textOf);
				expect(times).toEqual(['12 minutes ago', 'Yesterday', 'Dec 23, 2025', 'Dec 22, 2025']);
				const links = inPanel(HtmlLocator.role('link'));
				expect(session.root.all(links).map(Locator.textOf)).toEqual([
					'Open the repairs',
					'Open Due this week',
					'Open Floor plan'
				]);
				expect(attrOf(session, links, 'href')).toEqual([
					'/repairs/n%207',
					'/due-this-week',
					'/floor-plan'
				]);
				yield* press(session, inRow('The lift', HtmlLocator.role('link')));
				yield* session.expect(PANEL).toBeAbsent();
				expect(bellIn(session)).toBe('Notices, 3 unread');
			})
		));

	test('a person reads the text without a link to what they may not open', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn([
					notice('a', { text: 'A person left.', opens: { resourceName: 'People', id: '4' } }),
					notice('b', { text: 'Gone.', opens: { resourceName: 'Nowhere', id: '4' } }),
					notice('c', { text: 'No lens.', opens: { resourceName: 'Repairs', lens: 'Gone' } }),
					notice('d', { text: 'No page.', opens: { page: 'Gone' } }),
					notice('e', { text: 'No run.', opens: { run: 'gone' } })
				]);
				const links = inPanel(HtmlLocator.role('link'));
				const reception = yield* opened(told, { person: RECEPTION });
				expect(rowsIn(reception)).toHaveLength(5);
				expect(reception.root.all(links)).toHaveLength(0);
				const office = yield* opened(told);
				expect(office.root.all(links)).toHaveLength(1);
			})
		));

	test('a check marks one as read, a cross removes one, and the bell counts along', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn(many(3));
				const session = yield* opened(told);
				yield* press(session, inRow('Notice 1', button('Mark as read')));
				expect(bellIn(session)).toBe('Notices, 2 unread');
				yield* session.expect(inRow('Notice 1', button('Mark as read'))).toBeAbsent();
				yield* press(session, inRow('Notice 2', button('Remove')));
				expect(bellIn(session)).toBe('Notices, 1 unread');
				expect(rowsIn(session)).toHaveLength(2);
				expect(told.server.sends).toEqual([
					{ as: 'read', keys: ['1'] },
					{ as: 'removed', keys: ['2'] }
				]);
			})
		));

	test('"Mark all as read" leaves a notice that the person has not seen yet unread', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn(many(2));
				const session = yield* opened(told);
				told.server.list.push(notice('late', { at: NOW }));
				yield* press(session, inPanel(button('Mark all as read')));
				expect(bellIn(session)).toBe('Notices, 1 unread');
				yield* session.expect(inRow('Notice late', button('Mark as read'))).toExist();
				yield* press(session, inPanel(button('Remove all read')));
				expect(rowsIn(session).join()).toMatch(/^Unread ?Notice late[^,]*$/);
				yield* session.expect(inPanel(button('Remove all read'))).toBeAbsent();
			})
		));

	test('2,000 notices show in parts, and all of them go at once', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn(many(1500));
				const session = yield* opened(told);
				expect(rowsIn(session)).toHaveLength(50);
				yield* press(session, inPanel(button('Show 50 more')));
				expect(rowsIn(session)).toHaveLength(100);
				yield* press(session, inPanel(button('Mark all as read')));
				expect(bellIn(session)).toBe('Notices');
				expect(told.server.sends.map(({ keys }) => keys.length)).toEqual([1000, 500]);
			})
		));

	test('a mark that the server never confirms is taken back, and the panel says so', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn(many(2));
				const session = yield* opened(told);
				told.server.takes = false;
				told.server.confirms = Effect.fail({ _tag: 'Unknown' });
				yield* session.click(inRow('Notice 1', button('Remove')));
				expect(rowsIn(session)).toHaveLength(1);
				expect(bellIn(session)).toBe('Notices, 1 unread');
				yield* session.wait('10 minutes');
				yield* session.answered;
				expect(rowsIn(session)).toHaveLength(2);
				expect(bellIn(session)).toBe('Notices, 2 unread');
				yield* session.expect(inPanel(HtmlLocator.role('alert'))).toExist();
			})
		));

	test('a list that does not arrive says so and comes by itself', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn(many(1));
				const session = yield* opens(told);
				told.server.answers = false;
				yield* press(session, BELL);
				yield* session
					.expect(
						inPanel(
							Locator.text(
								'Your notices did not arrive. They will appear as soon as the server answers.'
							)
						)
					)
					.toExist();
				told.server.answers = true;
				yield* session.wait('30 seconds');
				yield* session.answered;
				expect(rowsIn(session)).toHaveLength(1);
			})
		));

	test('without a notice it says that there is none', () =>
		run(
			Effect.gen(function* () {
				const session = yield* opened(noticesIn([]));
				yield* session.expect(inPanel(Locator.text('You have no notices.'))).toExist();
				yield* session.expect(inPanel(button('Mark all as read'))).toBeAbsent();
			})
		));

	test('the bell goes on counting after the panel closed on a mark under way', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn(many(2));
				told.server.confirms = Effect.sleep('2 seconds');
				const session = yield* opened(told);
				yield* session.click(inRow('Notice 1', button('Mark as read')));
				yield* session.click(BELL);
				yield* session.settled;
				expect(bellIn(session)).toBe('Notices, 1 unread');
				yield* session.wait('5 seconds');
				yield* session.answered;
				expect(bellIn(session)).toBe('Notices, 1 unread');
				told.server.list.push(notice('late'));
				yield* session.wait('30 seconds');
				yield* session.answered;
				expect(bellIn(session)).toBe('Notices, 2 unread');
			})
		));

	test('a notice about an own run opens it, or gives its file', () =>
		run(
			Effect.gen(function* () {
				const file = WORKS.find(({ result }) => result?._tag === 'File') as OwnRun;
				const other = WORKS.find(({ result }) => result?._tag === 'Text') as OwnRun;
				const told = noticesIn(
					[
						notice('file', { text: 'The file.', opens: { run: file.id } }),
						notice('text', { text: 'The text.', opens: { run: other.id } })
					],
					[file, other]
				);
				const session = yield* opened(told);
				yield* session.expect(inRow('The file.', button('Download the file'))).toExist();
				yield* press(session, inRow('The text.', button('Show it in Your actions')));
				yield* session.expect(PANEL).toBeAbsent();
				yield* session.expect(HtmlLocator.role('dialog', { name: 'Your actions' })).toExist();
				expect(bellIn(session)).toBe('Notices, 1 unread');
			})
		));
});

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const onDemo = Effect.fn(function* (url: string, person = OFFICE) {
	const session = yield* visit(url, { person, measured: true, url: '/repairs' });
	yield* session.answered;
	return session;
});
const eventually = (session: Session, isTrue: () => boolean) =>
	Effect.gen(function* () {
		for (let left = 60; left > 0 && !isTrue(); left -= 1) {
			yield* Effect.sleep('100 millis');
			yield* session.wait('30 seconds');
			yield* session.answered;
		}
		expect(isTrue(), `${bellIn(session)} ${rowsIn(session).join()}`).toBe(true);
	});

describe('with the server of the demo', () => {
	test('what a person reads or removes on one device is read and removed on the other', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(few);
				for (const id of ['one', 'two', 'three'])
					yield* demo.notify({ id, to: { person: OFFICE }, text: `Notice ${id}` });
				const [laptop, phone] = [yield* onDemo(demo.url), yield* onDemo(demo.url)];
				for (const session of [laptop, phone]) {
					yield* eventually(session, () => bellIn(session) === 'Notices, 3 unread');
					yield* press(session, BELL);
				}
				yield* press(laptop, inRow('Notice one', button('Mark as read')));
				yield* press(laptop, inRow('Notice two', button('Remove')));
				yield* eventually(phone, () => bellIn(phone) === 'Notices, 1 unread');
				expect(rowsIn(phone)).toHaveLength(2);
				yield* phone.expect(inRow('Notice one', button('Mark as read'))).toBeAbsent();
				const porter = yield* onDemo(demo.url, RECEPTION);
				expect(bellIn(porter)).toBe('Notices');
			})
		));

	test('a mark whose receipt is lost counts once', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(few);
				yield* demo.notify({ id: 'one', to: { person: OFFICE }, text: 'Notice one' });
				const session = yield* onDemo(demo.url);
				yield* eventually(session, () => bellIn(session) === 'Notices, 1 unread');
				yield* press(session, BELL);
				yield* demo.dropReplyTo('PilasterMarkNotices');
				yield* session.click(inRow('Notice one', button('Mark as read')));
				yield* session.wait('5 seconds');
				yield* session.answered;
				expect(new Set(session.commandIds('PilasterMarkNotices')).size).toBe(1);
				expect(session.commandIds('PilasterMarkNotices')).toHaveLength(2);
				yield* session.expect(inPanel(HtmlLocator.role('alert'))).toBeAbsent();
				expect(bellIn(session)).toBe('Notices');
			})
		));

	test('a right that ends takes its notice out of the open panel and off the bell', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(few);
				yield* demo.notify({ id: 'all', to: MayChangeRooms, text: 'Notice to the right' });
				yield* demo.notify({ id: 'own', to: { person: OFFICE }, text: 'Notice to one' });
				const session = yield* onDemo(demo.url);
				yield* eventually(session, () => bellIn(session) === 'Notices, 2 unread');
				yield* press(session, BELL);
				expect(rowsIn(session)).toHaveLength(2);
				yield* demo.makeMember(OFFICE);
				yield* eventually(session, () => rowsIn(session).length === 1);
				expect(rowsIn(session)[0]).toContain('Notice to one');
				expect(bellIn(session)).toBe('Notices, 1 unread');
			})
		));
});

describe('on the phone', () => {
	const SHEET = HtmlLocator.role('dialog', { name: 'Sidebar' });

	test('the button of the menu tells of unread notices', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn(many(2));
				const session = yield* opens(told);
				yield* session.expect(button('Open sidebar, notices: 2 unread')).toExist();
				const quiet = yield* opens(noticesIn([]));
				yield* quiet.expect(button('Open sidebar')).toExist();
			})
		));

	test('a link closes panel and menu, and its notice is read all the same', () =>
		run(
			Effect.gen(function* () {
				const told = noticesIn([
					notice('lift', { opens: { resourceName: 'Repairs', id: '7' } }),
					notice('other')
				]);
				let confirmed = 0;
				told.server.confirms = Effect.andThen(
					Effect.sleep('1 second'),
					Effect.sync(() => void (confirmed += 1))
				);
				const session = yield* opens(told);
				yield* press(session, button('Open sidebar, notices: 2 unread'));
				yield* press(session, Locator.inside(SHEET, BELL));
				yield* session.click(inPanel(HtmlLocator.role('link')));
				yield* session.wait('2 seconds');
				yield* session.answered;
				yield* session.expect(PANEL).toBeAbsent();
				yield* session.expect(SHEET).toBeAbsent();
				expect(confirmed).toBe(1);
				yield* session.expect(button('Open sidebar, notices: 1 unread')).toExist();
			})
		));
});
