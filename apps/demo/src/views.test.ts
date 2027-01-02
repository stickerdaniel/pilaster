import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { PageEvents, queriesOf, RecordProps } from '#repo/ui/internal';
import { Bookings } from './bookings/Bookings.ts';
import { generateFixtures } from './fixtures.ts';
import { pagesWith } from './pages.ts';
import { Rooms } from './rooms/Rooms.ts';
import { button, headOf, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const DoorMessage = UiSchema.TaggedEnum({ Knocked: {} });

const Door = Html.component({
	name: 'Door',
	props: RecordProps,
	model: Schema.Null,
	message: DoorMessage,
	events: PageEvents,
	queries: {
		room: {
			query: queriesOf(Rooms).ReadRecord,
			args: ({ props: { id } }) => ({ id })
		}
	}
}).make({
	init: () => null,
	update: { Knocked: ($) => $.emit(PageEvents.OpenedForm({ id: $.props.id })) },
	view: (h) => {
		const room = Option.getOrNull(AsyncResult.value(h.queries.room))?.record;
		return h.section.children(
			h.h1.children(`The door of ${room?.name ?? '...'}`),
			h.button.on('click', DoorMessage.Knocked()).children('Knock')
		);
	}
});

const heading = HtmlLocator.role('heading', { level: 1 });
const [first] = set.rooms.toSorted((a, b) => (a.name < b.name ? -1 : 1));

test('one replaced cell stands in the generated list and on the generated page', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo(few);
		const views = pagesWith({
			Rooms: {
				cells: {
					capacity: (h, { value, record }) =>
						h.span.children(`${value} seats${record.icom ? ' and an intercom' : ''}`)
				}
			}
		});
		const session = yield* visit(url, { url: '/rooms', views });
		yield* session.answered;
		expect(session.rows()).toHaveLength(25);
		expect(session.rows()[0]).toMatch(new RegExp(`^${first?.name}`));
		expect(session.rows()[0]).toContain(
			`0${first?.capacity} seats${first?.icom ? ' and an intercom' : ''}`
		);
		yield* session.follow('/rooms?sort=capacity.desc');
		yield* session.answered;
		const most = Math.max(...set.rooms.map(({ capacity }) => capacity));
		expect(session.rows()[0]).toContain(`${most} seats`);
		yield* session.follow(`/rooms/${first?.id}`);
		yield* session.answered;
		yield* session.expect(heading).toHaveText(first?.name ?? '');
		yield* session.expect(Locator.text(`${first?.capacity} seats`)).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('one replaced page opens the generated form, and the list and the bookings stay', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo(few);
		const session = yield* visit(url, {
			url: '/rooms',
			views: pagesWith({ Rooms: { record: Door } })
		});
		yield* session.answered;
		expect(session.rows()).toHaveLength(25);
		yield* session.follow(`/rooms/${first?.id}`);
		yield* session.answered;
		yield* session.expect(heading).toHaveText(`The door of ${first?.name}`);
		yield* session.expect(Locator.text('History', { exact: false })).toBeAbsent();
		yield* session.click(button('Knock'));
		yield* session.answered;
		yield* session.type(HtmlLocator.label('Name'), 'Attic');
		yield* session.click(button('Save'));
		yield* session.answered;
		yield* session.expect(Locator.text('Attic saved')).toExist();
		yield* session.expect(heading).toHaveText('The door of Attic');
		yield* session.follow(`/bookings/${few.bookings[0]?.id}`);
		yield* session.answered;
		yield* session.expect(Locator.text('History', { exact: false })).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

const widthsIn = ({ root }: Effect.Success<ReturnType<typeof visit>>) =>
	root
		.all(HtmlLocator.role('columnheader'))
		.map((header) => ('attrs' in header ? String(header.attrs?.['style']) : ''))
		.map((style) => Number(/width: ?(?:calc\()?(\d+)px/.exec(style)?.[1]));

test('a column has the width of its field type or its title, and the definition can set another', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo(few);
		const session = yield* visit(url);
		yield* session.answered;
		const widths = widthsIn(session);
		const { widths: own, list } = Bookings;
		expect(list.map((field, index) => [field, widths[index]])).toEqual([
			['code', own.code],
			['roomId', 150],
			['personId', 200],
			['teamId', own.teamId],
			['start', 170],
			['end', 170],
			['status', 110]
		]);
		yield* session.follow('/rooms');
		yield* session.answered;
		const [capacity, , rate] = widthsIn(session).slice(4);
		expect(capacity).toBe(120);
		expect(rate).toBeGreaterThan(150);
	}).pipe(Effect.scoped, Effect.runPromise));

test('the application sets its own title for the sign-in, and the line under it only beside a logo', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo(few);
		const title = 'Who are you?';
		const text = 'Pick your name to open the front desk.';
		for (const { logo, first, says } of [
			{ logo: undefined, first: { title }, says: [title] },
			{ logo: undefined, first: { title, text }, says: [title, text] },
			{ logo: '/logo.svg', first: { title }, says: [title, 'Sign in to open the admin.'] },
			{ logo: '/logo.svg', first: { title, text: '' }, says: [title] }
		]) {
			const atSignIn = { title: 'Acme admin', logo, texts: { first } };
			expect(headOf(yield* visit(url, { person: null, atSignIn }))).toEqual(says);
		}
	}).pipe(Effect.scoped, Effect.runPromise));

test('the application sets its own text for the sign-in and keeps the usual one of the other', () =>
	Effect.gen(function* () {
		const { url, endSessionsOf } = yield* startDemo(few);
		const first = { title: 'Who are you?', text: 'Pick your name to open the front desk.' };
		const dialog = HtmlLocator.role('alertdialog');
		const session = yield* visit(url, {
			person: null,
			atSignIn: { title: 'Acme admin', texts: { first } }
		});
		yield* session.expect(Locator.inside(dialog, Locator.text(first.title))).toExist();
		yield* session.expect(Locator.inside(dialog, Locator.text(first.text))).toExist();

		const later = yield* visit(url, {
			person: '4',
			atSignIn: { title: 'Acme admin', texts: { first } }
		});
		yield* later.answered;
		yield* endSessionsOf('4');
		yield* later.setVisible(false);
		yield* later.setVisible(true);
		yield* later.progressed;
		yield* later.expect(Locator.inside(dialog, Locator.text('Your session has ended'))).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));
