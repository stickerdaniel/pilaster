import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { screenOf } from '#repo/core/internal';
import { DemoAdmin } from '../admin.ts';
import { personWith } from '../ChoosePerson.ts';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { GUEST, OFFICE } from '../testing/board.ts';
import { openForms } from '../testing/forms.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: [] };
vi.setConfig({ testTimeout: 60_000 });

const [studio] = set.rooms;
const [target] = set.repairs;
const closed = set.rooms.find(({ bookable }) => !bookable);
if (!studio || !target || !closed) throw new Error('a set without the records of these tests');
const PAGE = `/rooms/${studio.id}`;
const REPAIR = `/repairs/${target.id}`;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Pick<Effect.Success<ReturnType<typeof visit>>, 'root'>;

const input = (name: string) => Locator.inside(surface, HtmlLocator.label(name));
const inForm = (text: string) => Locator.inside(surface, Locator.text(text));
const KEEP = button('Save and keep editing');
const question = HtmlLocator.role('alertdialog');
const SAVED = inForm('All changes saved');
const GROUPS = ['Details', 'Texts', 'Booking rules'];
const UNUSED = 'Not in use: members cannot book.';
const unused = Locator.inside(
	surface,
	Locator.and(HtmlLocator.role('status'), Locator.text(UNUSED))
);

const textsOf = (nodes: ReadonlyArray<Parameters<typeof Locator.textOf>[0]>) =>
	nodes.map((node) => Locator.textOf(node).trim());
const linksIn = ({ root }: Session, name: string) =>
	textsOf(
		root.all(Locator.inside(HtmlLocator.role('navigation', { name }), HtmlLocator.role('link')))
	);
const inGroup = ({ root }: Session, name: string, tag: 'dt' | 'label') =>
	textsOf(root.all(Locator.inside(HtmlLocator.role('region', { name }), Locator.tag(tag))));

const crumbsIn = ({ root }: Session) =>
	textsOf(
		root.all(
			Locator.inside(
				HtmlLocator.role('navigation', { name: 'Breadcrumb' }),
				Locator.and(Locator.tag('li'), Locator.not(Locator.attr('aria-hidden', 'true')))
			)
		)
	).slice(1);
const withoutNote = (label: string) => label.replace(' (optional)', '');

const opened = Effect.fn(function* (path: string, person?: string) {
	const { url, client, clientOf } = yield* startDemo(few);
	const session = yield* visit(url, { url: path, ...(person && { person }) });
	yield* session.answered;
	const click = (name: string) => Effect.andThen(session.click(button(name)), session.answered);
	return {
		client,
		clientOf,
		session,
		click,
		room: Effect.map(client.RoomDetails({ id: studio.id }), (found) => found?.record),
		repair: Effect.map(client.RepairDetails({ id: target.id }), (found) => found?.record)
	};
});

test('form, page and description of a room have the same groups in the same order', () =>
	run(
		Effect.gen(function* () {
			const { session, click } = yield* opened(PAGE);
			const rules = [
				'Bookable by members',
				'Shortest booking',
				'Longest booking',
				'Slot length',
				'Time before a booking',
				'Time between two bookings',
				'Opening time',
				'Closing time',
				'Has to be confirmed',
				'Days ahead to confirm from'
			];
			expect(linksIn(session, 'On this page')).toEqual([...GROUPS, 'Bookings', 'Repairs']);
			expect(inGroup(session, 'Booking rules', 'dt')).toEqual(rules);
			yield* click('Edit');
			expect(linksIn(session, 'Groups')).toEqual(GROUPS);
			expect(inGroup(session, 'Booking rules', 'label').map(withoutNote)).toEqual(rules);
			for (const on of [Rooms.create, Rooms.update, 'detail'] as const) {
				const screen = screenOf(DemoAdmin, Rooms, { on, person: personWith('1'), values: studio });
				expect(screen._tag === 'Screen' && screen.groups).toEqual(['main', ...GROUPS.slice(1)]);
			}
		})
	));

test('a group without a visible input has no link, and a form with fewer than three groups no row', () =>
	run(
		Effect.gen(function* () {
			const { visit } = yield* openForms;
			const groupsFor = (path: string, person: string) =>
				Effect.map(visit(path, person), (session) => linksIn(session, 'Groups'));
			expect(yield* groupsFor('/orders/new', OFFICE)).toEqual([
				'Details',
				'Costs',
				'Packing',
				'Remarks'
			]);
			expect(yield* groupsFor('/orders/new', GUEST)).toEqual(['Details', 'Packing', 'Remarks']);
			expect(yield* groupsFor('/wishes/new', OFFICE)).toEqual(['Details', 'Remark', 'Reason']);
			expect(yield* groupsFor('/wishes/new', GUEST)).toEqual([]);
		})
	));

test('a link in the row has the address of its group and counts the refused inputs in it', () =>
	run(
		Effect.gen(function* () {
			const { session, click } = yield* opened(`${PAGE}/edit`);
			const link = (name: string) => HtmlLocator.role('link', { name });
			yield* session.expect(link('Details')).toHaveAttribute('aria-current', 'true');
			yield* session.expect(link('Booking rules')).toHaveAttribute('href', '#booking-rules');
			yield* session.type(input('Name'), '');
			yield* session.type(input('Shortest booking'), '5 h');
			yield* session.type(input('Longest booking'), '1 h');
			yield* session.type(input('Time between two bookings'), 'soon');
			yield* click('Save');
			expect(linksIn(session, 'Groups')).toEqual([
				'Details1 problem',
				'Texts',
				'Booking rules1 problem'
			]);
			yield* session.type(input('Name'), 'Amber Loft');
			yield* session.type(input('Time between two bookings'), '0');
			yield* click('Save');
			expect(linksIn(session, 'Groups')).toEqual(['Details', 'Texts', 'Booking rules2 problems']);
			yield* session.type(input('Longest booking'), '6 h');
			expect(linksIn(session, 'Groups')).toEqual(GROUPS);
		})
	));

test('rules that no booking needs keep their values, locked in the form and folded on the page', () =>
	run(
		Effect.gen(function* () {
			const { session, click, room } = yield* opened(`${PAGE}/edit`);
			const bookable = HtmlLocator.role('checkbox', { name: 'Bookable by members' });
			const others = ['Shortest booking', 'Opening time', 'Slot length'];
			yield* session.expect(unused).toBeAbsent();
			yield* session.click(bookable);
			yield* session.expect(unused).toExist();
			for (const name of others) yield* session.expect(input(name)).toHaveAttribute('readonly', '');
			yield* session.expect(input('Shortest booking')).toHaveValue('15 min');
			yield* session.click(bookable);
			yield* session.expect(input('Shortest booking')).toHaveAttribute('readonly', false);
			yield* session.click(bookable);
			yield* click('Save');
			expect(yield* room).toEqual({ ...studio, bookable: false });
			expect(inGroup(session, 'Booking rules', 'dt')).toEqual(['Bookable by members']);
			yield* session.expect(Locator.text(`9 other values. ${UNUSED}`)).toExist();
			yield* click('Show the values of Booking rules');
			expect(inGroup(session, 'Booking rules', 'dt')).toHaveLength(10);
			yield* session.expect(Locator.text('15 min')).toExist();
			yield* click('Hide the values of Booking rules');
			expect(inGroup(session, 'Booking rules', 'dt')).toHaveLength(1);
		})
	));

test('save and keep editing leaves the saved room in the form, and leaving asks nothing', () =>
	run(
		Effect.gen(function* () {
			const { session, room } = yield* opened(`${PAGE}/edit`);
			yield* session.expect(inForm('No unsaved changes')).toExist();
			yield* session.type(input('Capacity'), '7');
			yield* session.expect(inForm('1 unsaved change')).toExist();
			yield* session.click(KEEP);
			yield* session.answered;
			expect(yield* room).toEqual({ ...studio, capacity: 7 });
			yield* session.expect(SAVED).toExist();
			yield* session.expect(input('Capacity')).toHaveValue('7');
			yield* session.expect(input('Capacity')).toHaveAttribute('aria-describedby', false);
			yield* session.type(input('Capacity'), '8');
			yield* session.expect(inForm('Was 7')).toExist();
			yield* session.expect(inForm('1 unsaved change')).toExist();
			yield* session.follow('/rooms');
			yield* session.expect(question).toExist();
			yield* session.click(button('Keep editing'));
			yield* session.type(input('Capacity'), '7');
			yield* session.expect(SAVED).toExist();
			yield* session.follow('/rooms');
			yield* session.answered;
			yield* session.expect(question).toBeAbsent();
			expect(session.history.current().url).toBe('/rooms');
			expect(session.rows().find((row) => row.startsWith(studio.name))).toContain('7');
		})
	));

test('a save with open form reads as stored at once, in the input and in the path above it', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opened(`${PAGE}/edit`);
			yield* session.hold(['RoomDetails']);
			yield* session.type(input('Name'), 'Amber Loft');
			yield* session.type(input('Shortest booking'), '0:15');
			yield* session.click(KEEP);
			yield* session.progressed;
			yield* session.expect(SAVED).toExist();
			yield* session.expect(input('Shortest booking')).toHaveValue('15 min');
			expect(crumbsIn(session)).toEqual(['Rooms', 'Amber Loft', 'Edit']);
			yield* session.type(input('Name'), studio.name);
			yield* session.click(KEEP);
			yield* session.answered;
			yield* session.type(input('Shortest booking'), '0:15');
			yield* session.click(KEEP);
			yield* session.answered;
			yield* session.expect(SAVED).toExist();
			yield* session.expect(input('Shortest booking')).toHaveValue('15 min');
		})
	));

test('a second save holds the new revision, and still finds what somebody else changed since', () =>
	run(
		Effect.gen(function* () {
			const { session, client, repair } = yield* opened(`${REPAIR}/edit`);
			const cost = input('Cost in coins (optional)');
			const save = (typed: string, keys: { ctrl: true } | { meta: true }) =>
				Effect.andThen(
					session.type(cost, typed),
					Effect.andThen(session.press('s', keys), session.progressed)
				);
			yield* session.hold(['RepairDetails']);
			yield* save('51', { ctrl: true });
			yield* session.expect(SAVED).toExist();
			yield* save('52', { meta: true });
			yield* session.expect(SAVED).toExist();
			yield* session.answered;
			expect(yield* repair).toMatchObject({ title: target.title, cost: 52 });
			yield* session.press('s', { ctrl: true });
			yield* session.answered;
			expect(session.commandIds('UpdateRepair')).toHaveLength(2);
			yield* client.UpdateRepair({ id: target.id, revision: 3, changes: { cost: 60 } });
			yield* save('53', { ctrl: true });
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('alert')).toExist();
			yield* session.expect(cost).toHaveValue('53');
			expect(yield* repair).toMatchObject({ cost: 60 });
		})
	));

test('a refused save that keeps editing says why and keeps the input', () =>
	run(
		Effect.gen(function* () {
			const { session, room } = yield* opened(`${PAGE}/edit`);
			yield* session.type(input('Capacity'), '0');
			yield* session.press('s', { ctrl: true });
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('alert')).toExist();
			yield* session.expect(input('Capacity')).toHaveValue('0');
			yield* session.expect(SAVED).toBeAbsent();
			expect(yield* room).toEqual(studio);
		})
	));

test('a late answer sets back nothing that a save with open form has stored', () =>
	run(
		Effect.gen(function* () {
			const { session, clientOf } = yield* opened(`${PAGE}/edit`);
			yield* session.streamed;
			const late = yield* session.delayNext('RoomDetails');
			const other = yield* clientOf(OFFICE);
			yield* other.ChangeRoom({ roomId: studio.id, changes: { rate: 77 } });
			yield* session.until(late.caught);
			yield* session.type(input('Capacity'), '7');
			yield* session.click(KEEP);
			yield* session.answered;
			yield* session.expect(SAVED).toExist();
			yield* late.release;
			yield* session.answered;
			yield* session.streamed;
			yield* session.expect(input('Capacity')).toHaveValue('7');
			yield* session.expect(input('Coins per hour (optional)')).toHaveValue('77');
			yield* session.expect(SAVED).toExist();
		})
	));

test('a new room has one button to save, and the path above the form names the page', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opened('/rooms/new');
			yield* session.expect(button('Create room')).toExist();
			yield* session.expect(KEEP).toBeAbsent();
			expect(crumbsIn(session)).toEqual(['Rooms', 'New']);
			const { session: edit } = yield* opened(`${PAGE}/edit`);
			expect(crumbsIn(edit)).toEqual(['Rooms', studio.name, 'Edit']);
		})
	));

test('three languages have their switch in the bar of the row, and each group holds all of them', () =>
	Effect.gen(function* () {
		const { visit } = yield* openForms;
		const session = yield* visit('/exhibits/new');
		const bar = Locator.attr('data-slot', 'bar');
		const inBar = (role: 'navigation' | 'radiogroup') =>
			Locator.inside(bar, HtmlLocator.role(role));
		yield* session.expect(inBar('navigation')).toExist();
		yield* session.expect(inBar('radiogroup')).toExist();
		expect(linksIn(session, 'Groups')).toEqual(['Details', 'Teaser', 'Guide']);
		yield* session.type(input('Title (English, optional)'), 'Lantern');
		yield* session.submit('Create exhibit');
		expect(linksIn(session, 'Groups')).toEqual(['Details2 problems', 'Teaser', 'Guide']);
	}).pipe(Effect.scoped, Effect.runPromise));
