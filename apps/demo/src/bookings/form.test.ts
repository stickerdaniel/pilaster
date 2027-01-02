import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { PanelSource } from '#repo/core/internal';
import type { Booking } from '../booking.ts';
import { DemoSources, pagesWith } from '../pages.ts';
import { generateRecords } from '../testing/records.ts';
import { button, surface, visit } from '../testing/app.ts';
import { input } from '../testing/forms.ts';
import { startDemo } from '../testing/server.ts';
import { period, toInput } from './format.ts';

const HOUR = 3_600_000;
const { set, manifest } = Effect.runSync(generateRecords());
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const target = few.bookings[0] as Booking;
const pageOf = ({ id }: Booking) => `/bookings/${id}`;
const formOf = (booking: Booking) => `${pageOf(booking)}/edit`;
const recordOf = <R extends { readonly id: string }>(records: readonly R[], id: string) =>
	records.find((record) => record.id === id) as R;
const room = recordOf(set.rooms, target.roomId).name;
const person = recordOf(set.persons, manifest.B7.personId);
const teams = person.teamIds.map((id) => recordOf(set.teams, id).name);

const question = HtmlLocator.role('alertdialog');
const alerts = HtmlLocator.role('alert');
const times = (start: number, end: number) => period(start, end).replaceAll('\u00a0', ' ');
const shown = (text: string) => Locator.text(text, { exact: false });

type Session = Effect.Success<ReturnType<typeof visit>>;

const choices = (session: Session) =>
	session.root.all(HtmlLocator.role('option')).map(Locator.textOf);

const choose = Effect.fn(function* (session: Session, label: string, option: string) {
	yield* session.click(HtmlLocator.role('combobox', { name: label }));
	yield* session.click(HtmlLocator.role('option', { name: option }));
});

const typeTimes = Effect.fn(function* (session: Session, start: number, end: number) {
	yield* session.type(input('Start'), toInput(start));
	yield* session.type(input('End'), toInput(end));
});

const fillNew = Effect.fn(function* (session: Session, start: number, end: number) {
	yield* session.click(button('New booking'));
	yield* session.answered;
	yield* choose(session, 'Room', room);
	yield* choose(session, 'Person', person.name);
	yield* choose(session, 'Team', teams[1] ?? '');
	yield* typeTimes(session, start, end);
	yield* session.type(input('Reason (optional)'), 'Quarterly review');
});

const free = target.end + HOUR;
const startDay = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(
	free
);

test('an overlap stands at the time with the occupied period, and every input stays', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.click(button('New booking'));
			yield* session.answered;
			yield* choose(session, 'Room', room);
			yield* choose(session, 'Person', person.name);
			yield* session.click(HtmlLocator.role('combobox', { name: 'Team' }));
			expect(choices(session)).toEqual(teams);
			yield* session.click(HtmlLocator.role('option', { name: teams[1] ?? '' }));
			yield* typeTimes(session, target.start, target.end);
			yield* session.type(input('Reason (optional)'), 'Quarterly review');
			yield* session.click(button('Create booking'));
			yield* session.answered;

			yield* session
				.expect(alerts)
				.toHaveText(`The room is occupied on ${times(target.start, target.end)}.`);
			for (const label of ['Start', 'End'])
				yield* session.expect(input(label)).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(HtmlLocator.role('combobox', { name: 'Room' })).toHaveText(room);
			yield* session.expect(input('Start')).toHaveValue(toInput(target.start));
			yield* session.expect(input('Reason (optional)')).toHaveValue('Quarterly review');

			yield* typeTimes(session, free, free + HOUR);
			yield* session.expect(alerts).toBeAbsent();
			yield* session.click(button('Create booking'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown('BK-9 created')).toExist();
			expect(session.rowOf('9')).toContain(`${room}`);
			expect(session.rowOf('9')).toContain(teams[1]);
		})
	));

test('a room closed under the open form is refused at its input, and every input stays', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* fillNew(session, free, free + HOUR);
			yield* client.ChangeRoom({ roomId: target.roomId, changes: { icom: false } });
			yield* client.CloseRoom({ roomId: target.roomId });
			yield* session.click(button('Create booking'));
			yield* session.answered;
			expect(session.root.all(alerts).map(Locator.textOf)).toEqual([
				`${room} can no longer be booked. Choose another room.`
			]);
			const picker = HtmlLocator.role('combobox', { name: 'Room' });
			yield* session.expect(picker).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(input('Start')).toHaveValue(toInput(free));
			yield* session.expect(input('Reason (optional)')).toHaveValue('Quarterly review');
		})
	));

test('a form closes only after the answer, and the row shows nothing before it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.pick(target.id, 'Edit');
			yield* session.answered;
			const before = session.rowOf(target.id);
			yield* session.type(input('End'), toInput(target.end + HOUR));
			yield* session.hold(['ChangeBooking']);
			yield* session.click(button('Save'));
			yield* session.progressed;
			yield* session.expect(surface).toExist();
			expect(session.rowOf(target.id)).toBe(before);
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown(`${target.code} saved`)).toExist();
			expect(session.rowOf(target.id)).not.toBe(before);
			expect(session.history.current().url).toBe('/bookings');
		})
	));

test('a moved End stands on the page, in the list and in the history', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: pageOf(target), person: '4' });
			yield* session.answered;
			yield* session.click(button('Edit'));
			yield* session.answered;
			yield* session.type(input('End'), toInput(target.end + HOUR));
			yield* session.type(input('Reason (optional)'), '');
			yield* session.expect(shown('2 unsaved changes')).toExist();
			yield* session.click(button('Save'));
			yield* session.answered;

			const { url: at } = session.history.current();
			expect(at).toBe(pageOf(target));
			const hour = (time: number) =>
				new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(time);
			const [latest] = session.root
				.all(Locator.inside(Locator.tag('ol'), Locator.tag('li')))
				.map(Locator.textOf)
				.filter((text) => text.includes(','));
			expect(latest).toContain(recordOf(set.persons, '4').name);
			expect(latest).toMatch(new RegExp(`End ${hour(target.end)} .*${hour(target.end + HOUR)}`));
			expect(latest).toMatch(new RegExp(`Reason ${target.reason} .*-`));
			expect(latest).not.toContain('Start');

			yield* session.follow('/bookings');
			yield* session.answered;
			expect(session.rowOf(target.id)).toContain(hour(target.end + HOUR));
		})
	));

const KINDS = [
	{
		kind: 'create',
		command: 'SubmitBooking',
		save: 'Create booking',
		open: (session: Session) => fillNew(session, free, free + HOUR),
		start: toInput(free),
		toast: 'BK-9 created',
		count: 9
	},
	{
		kind: 'edit',
		command: 'ChangeBooking',
		save: 'Save',
		open: Effect.fn(function* (session: Session) {
			yield* session.pick(target.id, 'Edit');
			yield* session.answered;
			yield* typeTimes(session, free, free + HOUR);
		}),
		start: toInput(free),
		toast: `${target.code} saved`,
		count: 8
	}
] as const;

for (const { kind, command, save, open, start, toast, count } of KINDS) {
	test(`${kind}: one dropped reply ends in one commit, and nothing reads as saved before the answer`, () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(few);
				const session = yield* visit(demo.url);
				yield* session.answered;
				yield* open(session);
				yield* demo.dropReplyTo(command);
				yield* session.click(button(save));
				yield* session.progressed;
				yield* session.expect(surface).toExist();
				yield* session.expect(shown(toast)).toBeAbsent();
				yield* session.wait('1 second');
				yield* session.answered;
				yield* session.expect(surface).toBeAbsent();
				yield* session.expect(shown(toast)).toExist();
				const [first, ...resent] = session.commandIds(command);
				expect(resent).toEqual([first]);
				expect(session.codes()).toHaveLength(count);
				const total = yield* demo.client.BookingCount({ search: '' });
				expect(total).toBe(count);
			})
		));

	test(`${kind}: without any answer the form keeps the input and sends it again under the same id`, () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(few);
				const session = yield* visit(demo.url);
				yield* session.answered;
				yield* open(session);
				yield* demo.cut;
				yield* session.click(button(save));
				yield* session.wait('2 seconds');
				yield* session.expect(shown('No answer yet')).toExist();
				yield* Effect.andThen(session.progressed, session.wait('2 seconds')).pipe(
					Effect.repeat({ times: 3 })
				);
				yield* session.progressed;
				yield* session.expect(shown('No answer from the server')).toExist();
				yield* session.expect(input('Start')).toHaveValue(start);
				yield* session.expect(input('Start')).toHaveAttribute('readonly', '');

				yield* session.click(button('Cancel'));
				yield* session.expect(question).toHaveText(/It may or may not be saved/);
				yield* session.click(button('Keep editing'));

				yield* demo.restore;
				yield* session.click(button('Send again'));
				yield* session.answered;
				yield* session.expect(surface).toBeAbsent();
				yield* session.expect(shown(toast)).toExist();
				expect(new Set(session.commandIds(command)).size).toBe(1);
			})
		));

	test(`${kind}: a connection cut after the receipt shows the booking as saved and the list as behind`, () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(few);
				const session = yield* visit(demo.url);
				yield* session.answered;
				yield* open(session);
				yield* session.hold();
				yield* session.click(button(save));
				yield* session.progressed;
				yield* demo.cut;
				yield* session.answered;
				yield* session.expect(surface).toBeAbsent();
				yield* session.expect(shown(toast)).toExist();
				yield* session.expect(shown('Saved. The list is not up to date yet.')).toExist();
				if (kind === 'edit') expect(session.rowOf(target.id)).toContain(startDay);

				yield* demo.restore;
				yield* session.wait('2 seconds');
				yield* session.answered;
				yield* session.expect(shown('Saved. The list is not up to date yet.')).toBeAbsent();
				expect(session.codes()).toHaveLength(count);
				expect(session.commandIds(command)).toHaveLength(1);
			})
		));
}

const behind = shown('Saved. The list is not up to date yet.');
const LATE = 60_000;

const createBehindTheList = Effect.fn(function* (
	url = '/bookings',
	options: Parameters<typeof visit>[1] = {}
) {
	const demo = yield* startDemo(few);
	const session = yield* visit(demo.url, { url, ...options });
	yield* session.answered;
	yield* fillNew(session, free, free + HOUR);
	yield* Latch.close(demo.rows);
	yield* session.click(button('Create booking'));
	yield* session.answered;
	return { ...demo, session };
});

const staysBehind = Effect.fn(function* (session: Session) {
	yield* session.expect(behind).toExist();
	expect(session.codes()).toHaveLength(8);
});

test.concurrent.each([
	{ list: 'list', seconds: 14, step: '2 seconds', steps: 7, url: '/bookings' },
	{
		list: 'long list',
		seconds: 40,
		step: '10 seconds',
		steps: 4,
		url: '/bookings?page_size=10000'
	}
] as const)(
	'a booking that reaches the $list $seconds seconds late stands there by itself, and the list says so until then',
	({ step, steps, url }) =>
		run(
			Effect.gen(function* () {
				const { session, rows } = yield* createBehindTheList(url);
				yield* session.expect(shown('BK-9 created')).toExist();
				yield* staysBehind(session);
				yield* Effect.repeat(
					session
						.wait(step)
						.pipe(Effect.andThen(session.answered), Effect.andThen(staysBehind(session))),
					{ times: steps - 1 }
				);
				yield* Latch.open(rows);
				yield* session.wait('2 seconds');
				yield* session.answered;
				expect(session.codes()).toHaveLength(9);
				yield* session.expect(behind).toBeAbsent();
			})
		),
	LATE
);

test.concurrent(
	'a row keeps the new time of its booking while the list lacks the change',
	() =>
		run(
			Effect.gen(function* () {
				const { url, rows } = yield* startDemo(few);
				const session = yield* visit(url);
				yield* session.answered;
				yield* session.pick(target.id, 'Edit');
				yield* session.answered;
				yield* typeTimes(session, free, free + HOUR);
				yield* Latch.close(rows);
				yield* session.click(button('Save'));
				yield* session.answered;
				const changed = session.rowOf(target.id);
				expect(changed).toContain(startDay);
				for (let round = 0; round < 3; round += 1) {
					yield* staysBehind(session);
					expect(session.rowOf(target.id)).toBe(changed);
					yield* session.wait('10 seconds');
					yield* session.answered;
				}
				yield* Latch.open(rows);
				yield* session.wait('2 seconds');
				yield* session.answered;
				yield* session.expect(behind).toBeAbsent();
				expect(session.rowOf(target.id)).toBe(changed);
			})
		),
	LATE
);

test.concurrent(
	'a booking that never reaches the list holds no other list, and the notice goes after a minute',
	() =>
		run(
			Effect.gen(function* () {
				const { session } = yield* createBehindTheList();
				const asked = performance.now();
				yield* session.follow('/bookings/calendar');
				yield* session.answered;
				yield* session.expect(shown('Saved. The calendar is not up to date yet.')).toExist();
				yield* session.follow('/bookings?sort=start.desc');
				yield* session.answered;
				expect(performance.now() - asked).toBeLessThan(5000);
				yield* staysBehind(session);
				yield* session.wait('30 seconds');
				yield* session.answered;
				yield* staysBehind(session);
				yield* session.wait('30 seconds');
				yield* session.wait('2 seconds');
				yield* session.answered;
				yield* session.expect(behind).toBeAbsent();
				expect(session.codes()).toHaveLength(8);
			})
		),
	LATE
);

test.concurrent(
	'the dashboard, the menu and the search answer without the late booking, and the numbers and rows that lack it say so',
	() =>
		run(
			Effect.gen(function* () {
				const { session, rows } = yield* createBehindTheList('/bookings', {
					measured: true,
					views: pagesWith({}, Layer.merge(DemoSources, Layer.succeed(PanelSource, {})))
				});
				const textsIn = (where: Locator.Locator) =>
					session.root.all(where).map((node) => Locator.textOf(node).replace(/\s+/g, ' ').trim());
				const main = (inside: Locator.Locator) =>
					textsIn(Locator.inside(Locator.tag('main'), inside));
				const numbers = () =>
					[...main(Locator.tag('li')), ...main(Locator.tag('section'))].filter((text) =>
						/^(Future requests|Bookings)/.test(text)
					);
				const OLD = /Not up to date/;
				const waiting = Locator.inside(
					HtmlLocator.role('navigation', { name: 'Menu' }),
					HtmlLocator.role('link', { name: /^Bookings/ })
				);
				yield* session.follow('/');
				yield* session.answered;
				expect(numbers()).toHaveLength(5);
				expect(numbers().filter((text) => !OLD.test(text))).toEqual([]);
				expect(
					main(Locator.tag('li')).filter(
						(text) => text.startsWith('Open repairs') && OLD.test(text)
					)
				).toEqual([]);
				yield* session.follow('/rooms');
				yield* session.answered;
				yield* session.expect(behind).toExist();
				yield* Effect.repeat(Effect.andThen(session.wait('1 second'), session.answered), {
					times: 29
				});
				expect(textsIn(waiting)).toEqual(['Bookings 2 waiting']);
				yield* session.click(button('Search everything'));
				yield* session.answered;
				yield* session.type(HtmlLocator.role('combobox', { name: 'Search' }), person.name);
				yield* session.wait('300 millis');
				yield* session.answered;
				const found = textsIn(
					Locator.inside(
						HtmlLocator.role('group', { name: 'Bookings' }),
						HtmlLocator.role('option')
					)
				);
				expect(found.join()).toContain('BK-');
				expect(found.join()).not.toContain('BK-9');
				yield* Latch.open(rows);
				yield* session.wait('5 seconds');
				yield* session.answered;
				yield* session.expect(behind).toBeAbsent();
				yield* session.follow('/');
				yield* session.answered;
				expect(numbers()).toHaveLength(5);
				expect(numbers().filter((text) => OLD.test(text))).toEqual([]);
			})
		),
	LATE
);

test('the id of a new booking does not tell the id of the command that made it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* fillNew(session, free, free + HOUR);
			yield* session.click(button('Create booking'));
			yield* session.answered;
			const commandIds = session.commandIds('SubmitBooking');
			expect(commandIds).toHaveLength(1);
			expect(session.inputs('SubmitBooking')).toEqual([
				expect.objectContaining({ bookingId: expect.not.stringMatching(String(commandIds[0])) })
			]);
		})
	));

const twoEdits = Effect.fn(function* (url: string) {
	const a = yield* visit(url, { person: '4', url: formOf(target) });
	const b = yield* visit(url, { person: '5', url: formOf(target) });
	yield* a.answered;
	yield* b.answered;
	return { a, b };
});

const save = (session: Session) => Effect.andThen(session.click(button('Save')), session.answered);

test('two people change different fields of one booking, and both changes stay', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const { a, b } = yield* twoEdits(url);
			yield* a.type(input('End'), toInput(target.end + HOUR));
			yield* b.type(input('Reason (optional)'), 'Pitch rehearsal, second round');
			yield* save(a);
			yield* save(b);
			yield* b.expect(surface).toBeAbsent();
			expect(yield* client.BookingRecord({ bookingId: target.id })).toMatchObject({
				end: target.end + HOUR,
				reason: 'Pitch rehearsal, second round'
			});
		})
	));

test('a moved Start and a longer End of two people are a conflict that keeps the input', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const { a, b } = yield* twoEdits(url);
			const movedStart = target.start - HOUR;
			yield* a.type(input('Start'), toInput(movedStart));
			yield* a.type(input('Reason (optional)'), 'Moved forward');
			yield* b.type(input('End'), toInput(target.end + HOUR));
			yield* save(a);
			yield* save(b);
			yield* b.expect(surface).toExist();
			yield* b
				.expect(alerts)
				.toHaveText(
					`${recordOf(set.persons, '4').name} changed the time to ${times(movedStart, target.end)} while you typed.`
				);
			yield* b.expect(input('Start')).toHaveValue(toInput(target.start));
			yield* b.expect(input('End')).toHaveValue(toInput(target.end + HOUR));
			yield* b.expect(input('Reason (optional)')).toHaveValue('Moved forward');
			yield* b.expect(button('Use theirs for start')).toExist();
			const record = client.BookingRecord({ bookingId: target.id });
			expect(yield* record).toMatchObject({ start: movedStart, end: target.end });

			yield* save(b);
			yield* b.expect(surface).toBeAbsent();
			expect(yield* record).toMatchObject({
				start: target.start,
				end: target.end + HOUR,
				reason: 'Moved forward'
			});
		})
	));

test('two new ends of two people ask for a choice of the whole time', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const { a, b } = yield* twoEdits(url);
			yield* a.type(input('End'), toInput(target.end + HOUR));
			yield* b.type(input('End'), toInput(target.end + 2 * HOUR));
			yield* save(a);
			yield* save(b);
			yield* b.expect(input('End')).toHaveValue(toInput(target.end + 2 * HOUR));
			yield* b.click(button('Use theirs for start'));
			yield* b.expect(input('End')).toHaveValue(toInput(target.end + HOUR));
			yield* save(b);
			yield* b.expect(surface).toBeAbsent();
			expect(yield* client.BookingRecord({ bookingId: target.id })).toMatchObject({
				start: target.start,
				end: target.end + HOUR
			});
		})
	));

test('a new person and a new team of two people are a conflict', () =>
	run(
		Effect.gen(function* () {
			const several = few.bookings.find(
				({ personId }) => recordOf(set.persons, personId).teamIds.length > 1
			) as Booking;
			const { teamIds } = recordOf(set.persons, several.personId);
			const otherTeam = recordOf(set.teams, teamIds.find((id) => id !== several.teamId) ?? '');
			const { url } = yield* startDemo(few);
			const a = yield* visit(url, { person: '4', url: formOf(several) });
			const b = yield* visit(url, { person: '5', url: formOf(several) });
			yield* a.answered;
			yield* b.answered;
			yield* choose(a, 'Person', recordOf(set.persons, '1').name);
			yield* choose(b, 'Team', otherTeam.name);
			yield* save(a);
			yield* save(b);
			yield* b
				.expect(alerts)
				.toHaveText(
					`${recordOf(set.persons, '4').name} changed the person to ${recordOf(set.persons, '1').name}, ${teamNameOf('1')} while you typed.`
				);
			yield* b.expect(HtmlLocator.role('combobox', { name: 'Team' })).toHaveText(otherTeam.name);
		})
	));

const teamNameOf = (personId: string) =>
	recordOf(set.teams, recordOf(set.persons, personId).teamIds[0] ?? '').name;

test('a change of another booking of the same room is no conflict', () =>
	run(
		Effect.gen(function* () {
			const inRoom = set.bookings.filter(({ roomId }) => roomId === target.roomId).slice(0, 2);
			const [mine, other] = inRoom as [Booking, Booking];
			const { url, client } = yield* startDemo({ ...set, bookings: inRoom });
			const session = yield* visit(url, { url: formOf(mine) });
			yield* session.answered;
			yield* session.type(input('End'), toInput(mine.end + HOUR));
			yield* client.ChangeBooking({
				bookingId: other.id,
				roomId: other.roomId,
				revision: other.revision,
				changes: { end: other.end + HOUR }
			});
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			expect(yield* client.BookingRecord({ bookingId: mine.id })).toMatchObject({
				end: mine.end + HOUR
			});
		})
	));

test('a booking removed meanwhile leaves Close alone, with the reason and the input', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: formOf(target) });
			yield* session.answered;
			yield* session.type(input('Reason (optional)'), 'Pitch rehearsal');
			yield* client.RemoveBooking({ bookingId: target.id, roomId: target.roomId });
			yield* save(session);
			yield* session.expect(alerts).toHaveText(/^BK-1 was not saved/);
			yield* session.expect(shown(`${recordOf(set.persons, '1').name} removed it at `)).toExist();
			yield* session.expect(input('Reason (optional)')).toHaveValue('Pitch rehearsal');
			yield* session.expect(button('Save')).toBeAbsent();
		})
	));

test('a link to the form opens it over its booking, and closing leaves the page', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: formOf(target) });
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText(target.code);
			yield* session.expect(shown(`Edit ${target.code}`)).toExist();
			yield* session.expect(input('Start')).toHaveValue(toInput(target.start));
			yield* session.click(button('Cancel'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe(pageOf(target));
		})
	));

test('Create another keeps an empty form open, and the list holds the first booking', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* fillNew(session, free, free + HOUR);
			const again = HtmlLocator.role('checkbox', { name: 'Create another' });
			yield* session.click(again);
			yield* session.click(button('Create booking'));
			yield* session.answered;
			yield* session.expect(shown('BK-9 created')).toExist();
			yield* session.expect(input('Start')).toHaveValue('');
			yield* session.expect(input('Reason (optional)')).toHaveValue('');
			yield* session.expect(again).toHaveAttribute('aria-checked', 'true');
			expect(session.rowOf('9')).toBeDefined();
		})
	));

test('a person with one team gets it at once, and an empty form names each missing input', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/bookings/new' });
			yield* session.answered;
			yield* session.click(button('Create booking'));
			expect(session.root.all(alerts).map(Locator.textOf)).toEqual([
				'Choose a room.',
				'Choose a person.',
				'Enter a start.',
				'Enter an end.'
			]);
			yield* choose(session, 'Person', recordOf(set.persons, '1').name);
			yield* session
				.expect(HtmlLocator.role('combobox', { name: 'Team' }))
				.toHaveText(teamNameOf('1'));
			yield* typeTimes(session, free + HOUR, free);
			yield* session.click(button('Create booking'));
			expect(session.root.all(alerts).map(Locator.textOf)).toEqual([
				'Choose a room.',
				'The end must be after the start.'
			]);
			expect(session.commandIds('SubmitBooking')).toEqual([]);
		})
	));

test('a chosen Start sets an empty End one hour later, and an End the person chose stays', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/bookings/new' });
			yield* session.answered;
			const end = session.expect(input('End'));
			yield* session.click(button('Create booking'));
			expect(session.root.all(alerts).map(Locator.textOf)).toContain('Enter an end.');

			yield* session.type(input('Start'), toInput(free));
			yield* end.toHaveValue(toInput(free + HOUR));
			expect(session.root.all(alerts).map(Locator.textOf)).toEqual([
				'Choose a room.',
				'Choose a person.'
			]);
			yield* session.type(input('Start'), toInput(free + 2 * HOUR));
			yield* end.toHaveValue(toInput(free + 3 * HOUR));
			yield* session.type(input('Start'), '');
			yield* end.toHaveValue('');
			yield* session.type(input('Start'), toInput(free));
			yield* end.toHaveValue(toInput(free + HOUR));

			yield* session.type(input('End'), toInput(free + 4 * HOUR));
			yield* session.type(input('Start'), toInput(free + 3 * HOUR));
			yield* end.toHaveValue(toInput(free + 4 * HOUR));
			yield* session.type(input('Start'), toInput(free + 2 * HOUR));
			yield* end.toHaveValue(toInput(free + 4 * HOUR));

			yield* session.type(input('End'), '');
			yield* session.type(input('Reason (optional)'), 'Quarterly review');
			yield* end.toHaveValue('');
			yield* session.type(input('Start'), toInput(free));
			yield* end.toHaveValue(toInput(free + HOUR));

			yield* choose(session, 'Room', room);
			yield* choose(session, 'Person', recordOf(set.persons, '1').name);
			yield* session.click(button('Create booking'));
			yield* session.answered;
			expect(session.inputs('SubmitBooking')).toMatchObject([{ start: free, end: free + HOUR }]);
		})
	));

test('a moved Start of an existing booking leaves its End alone', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: formOf(target) });
			yield* session.answered;
			yield* session.type(input('Start'), toInput(target.start - HOUR));
			yield* session.expect(input('End')).toHaveValue(toInput(target.end));
		})
	));

test('the teams follow the person, and a team that no longer fits leaves the input', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/bookings/new' });
			yield* session.answered;
			const team = HtmlLocator.role('combobox', { name: 'Team' });
			yield* session.expect(team).toBeDisabled();
			yield* choose(session, 'Person', person.name);
			const [kept = '', lost = ''] = person.teamIds;
			const others = set.persons.filter(({ id }) => id !== person.id);
			const sharing = others.find(
				({ teamIds }) => teamIds.length > 1 && teamIds.includes(kept) && !teamIds.includes(lost)
			);
			if (!sharing) throw new Error('no other person shares a team');

			yield* choose(session, 'Team', recordOf(set.teams, kept).name);
			yield* choose(session, 'Person', sharing.name);
			yield* session.expect(team).toHaveText(recordOf(set.teams, kept).name);
			yield* session.click(team);
			expect(choices(session)).toEqual(sharing.teamIds.map((id) => recordOf(set.teams, id).name));
			yield* session.click(HtmlLocator.role('option', { name: recordOf(set.teams, kept).name }));

			yield* choose(session, 'Person', person.name);
			yield* choose(session, 'Team', recordOf(set.teams, lost).name);
			yield* choose(session, 'Person', sharing.name);
			yield* session.expect(team).toHaveText('Choose a team');
			yield* session.click(button('Create booking'));
			expect(session.root.all(alerts).map(Locator.textOf)).toContain('Choose a team.');
			yield* choose(session, 'Person', recordOf(set.persons, '1').name);
			yield* session.expect(team).toHaveText(teamNameOf('1'));
			expect(session.root.all(alerts).map(Locator.textOf)).not.toContain('Choose a team.');
			const [first, openings, returnsToOnePerson] = [1, 8, 2];
			expect(session.inputs('BookingOptions')).toHaveLength(first + openings + returnsToOnePerson);
		})
	));

test('a save waits for the choices that follow a field, and then goes on by itself', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* fillNew(session, free, free + HOUR);
			yield* session.hold(['BookingOptions']);
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* choose(session, 'Person', recordOf(set.persons, '1').name);
			yield* session.click(button('Create booking'));
			yield* session.progressed;
			expect(session.commandIds('SubmitBooking')).toEqual([]);
			yield* session.expect(alerts).toBeAbsent();
			yield* session.expect(surface).toExist();
			yield* session.answered;
			expect(session.commandIds('SubmitBooking')).toHaveLength(1);
			yield* session.expect(surface).toBeAbsent();
			expect(session.rowOf('9')).toContain(teamNameOf('1'));
		})
	));

test('the person picker finds a person by a part of the name', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/bookings/new' });
			yield* session.answered;
			yield* session.click(HtmlLocator.role('combobox', { name: 'Person' }));
			expect(choices(session).length).toBeGreaterThan(5);
			yield* session.type(input('Search person'), 'quill');
			expect(choices(session)).toHaveLength(1);
			const { name } = recordOf(set.persons, '3');
			expect(choices(session)[0]).toContain(name);
			yield* session.type(input('Search person'), name.split(' ').toReversed().join(' '));
			expect(choices(session)).toEqual([expect.stringContaining(name)]);
		})
	));

test('leaving a form with input asks first, and one without closes at once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.click(button('New booking'));
			yield* session.answered;
			yield* session.click(button('Cancel'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/bookings');

			yield* session.click(button('New booking'));
			yield* session.answered;
			yield* session.type(input('Reason (optional)'), 'Quarterly');
			yield* session.click(button('Cancel'));
			yield* session.expect(question).toExist();
			yield* session.click(button('Keep editing'));
			yield* session.expect(input('Reason (optional)')).toHaveValue('Quarterly');
			session.history.go(-1);
			yield* session.settled;
			yield* session.expect(question).toExist();
			yield* session.click(button('Discard'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/bookings');
		})
	));

test('a form that opens again reads the options anew and holds no earlier value', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			const read = () => session.inputs('BookingOptions').length;
			yield* fillNew(session, free, free + HOUR);
			expect(read()).toBe(4);
			yield* session.click(button('Cancel'));
			yield* session.click(button('Discard'));
			yield* session.answered;

			yield* session.click(button('New booking'));
			yield* session.answered;
			expect(read()).toBe(1);
			yield* session
				.expect(HtmlLocator.role('combobox', { name: 'Person' }))
				.toHaveText('Choose a person');
			for (const label of ['Start', 'End', 'Reason (optional)'])
				yield* session.expect(input(label)).toHaveValue('');
			yield* session.expect(shown('3 teams to choose from')).toBeAbsent();
			yield* session.click(button('Cancel'));
			yield* session.answered;

			yield* session.pick(target.id, 'Edit');
			yield* session.answered;
			yield* session.type(input('End'), toInput(target.end + HOUR));
			yield* save(session);
			yield* session.pick(target.id, 'Edit');
			yield* session.answered;
			expect(read()).toBe(2);
			yield* session.expect(input('End')).toHaveValue(toInput(target.end + HOUR));
			yield* session.expect(shown('No unsaved changes')).toExist();
			expect(session.root.all(surface).map(Locator.textOf)[0]).not.toContain('Was ');
		})
	));

test('Save without a change closes the form and sends nothing', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: formOf(target) });
			yield* session.answered;
			yield* session.expect(shown('No unsaved changes')).toExist();
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			expect(session.commandIds('ChangeBooking')).toEqual([]);
		})
	));

test('Edit on a booking that another person has removed opens its page', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* client.RemoveBooking({ bookingId: target.id, roomId: target.roomId });
			yield* session.pick(target.id, 'Edit');
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText(target.code);
			yield* session.expect(Locator.attr('data-slot', 'badge')).toHaveText('Removed');
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('a year with five digits gets a message at its input, and nothing is sent before it is corrected', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: formOf(target) });
			yield* session.answered;
			yield* session.type(input('Reason (optional)'), 'Pitch rehearsal');
			yield* session.type(input('End'), `1${toInput(target.end)}`);
			yield* save(session);
			yield* session.expect(alerts).toHaveText('Enter a date with a four-digit year.');
			yield* session.expect(input('End')).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(input('Reason (optional)')).toHaveValue('Pitch rehearsal');
			expect(session.commandIds('ChangeBooking')).toEqual([]);

			yield* session.type(input('End'), toInput(target.end + HOUR));
			yield* session.expect(alerts).toBeAbsent();
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown(`${target.code} saved`)).toExist();
		})
	));
