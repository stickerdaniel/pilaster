import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { generateRecords } from './testing/records.ts';
import { Rooms } from './rooms/Rooms.ts';
import { button, searchField, visit } from './testing/app.ts';
import { openForms } from './testing/forms.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateRecords());
const reasons = ['50 % off', '50 off'];
const few = {
	...set,
	bookings: set.bookings
		.slice(0, 40)
		.map((booking, index) => ({ ...booking, reason: reasons[index] ?? booking.reason }))
};
const [first, second] = few.bookings as [
	(typeof few.bookings)[number],
	(typeof few.bookings)[number]
];
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const another = few.bookings.find(({ personId }) => personId !== first.personId)?.personId ?? '';
const { access } = Rooms;
const RECEPTION = '10';

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<Session['click']>[0];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	Object.assign(Object.getPrototypeOf(Rooms), { access });
});

const option = (name: string) => HtmlLocator.role('option', { name });
const editor = (title: string) => HtmlLocator.role('dialog', { name: title });
const alert = Locator.inside(HtmlLocator.role('dialog'), HtmlLocator.role('alert'));
const field = (label: string) =>
	Locator.inside(HtmlLocator.role('dialog'), HtmlLocator.label(label));
const press = (session: Pick<Session, 'click' | 'answered'>, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const textsOf = (session: Pick<Session, 'root'>, target: Parameters<Session['root']['all']>[0]) =>
	session.root.all(target).map(Locator.textOf);
const type = Effect.fn(function* (
	session: Pick<Session, 'type' | 'wait' | 'answered'>,
	label: string,
	text: string
) {
	yield* session.type(field(label), text);
	yield* session.wait('300 millis');
	yield* session.answered;
});
const opened = Effect.fn(function* (
	api: string,
	url: string,
	options: NonNullable<Parameters<typeof visit>[1]> = {}
) {
	const session = yield* visit(api, { url, measured: true, ...options });
	yield* session.answered;
	return session;
});
const edits = Effect.fn(function* (session: Session, title: string) {
	yield* press(session, button('Filter'));
	yield* press(session, option(title));
	yield* session.expect(editor(title)).toExist();
});
const addressOf = ({ history }: Pick<Session, 'history'>) => history.current().url;

test('one button offers every filter, and each choice becomes a chip that opens it again', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/bookings');
			yield* session.expect(button('All statuses')).toExist();
			yield* press(session, button('Filter'));
			expect(textsOf(session, HtmlLocator.role('option'))).toEqual([
				'Status',
				'Room',
				'Person',
				'End',
				'Reason'
			]);
			yield* press(session, option('Person'));
			yield* session.expect(button('All persons')).toExist();
			yield* press(session, option(nameOf(first.personId)));
			expect(addressOf(session)).toBe(`/bookings?personId=${first.personId}`);
			yield* session.expect(button(`Person: ${nameOf(first.personId)}`)).toExist();
			yield* session.expect(button('All statuses')).toExist();
			const theirs = few.bookings.filter(({ personId }) => personId === first.personId);
			expect(session.codes()).toEqual(theirs.map(({ id }) => id).slice(0, 25));

			yield* press(session, button('Filter'));
			yield* session.expect(button('All statuses')).toBeAbsent();
			yield* press(session, HtmlLocator.role('option', { name: /^Person/ }));
			yield* session
				.expect(option(nameOf(first.personId)))
				.toHaveAttribute('aria-selected', 'true');
			yield* press(session, option(nameOf(first.personId)));
			expect(addressOf(session)).toBe('/bookings');
		})
	));

test('Back takes back one filter at a time, with all values that one visit of its editor chose', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/bookings?page_size=50');
			yield* press(session, button('All statuses'));
			yield* press(session, option('Requested'));
			yield* press(session, option('Confirmed'));
			expect(addressOf(session)).toBe('/bookings?status=requested&status=confirmed&page_size=50');
			yield* edits(session, 'Person');
			yield* press(session, option(nameOf(first.personId)));
			yield* press(session, option(nameOf(another)));
			yield* session
				.expect(button(`Person: ${nameOf(first.personId)} or ${nameOf(another)}`))
				.toExist();

			session.history.go(-1);
			yield* session.answered;
			expect(addressOf(session)).toBe('/bookings?status=requested&status=confirmed&page_size=50');
			session.history.go(-1);
			yield* session.answered;
			expect(addressOf(session)).toBe('/bookings?page_size=50');
		})
	));

test('a text with a percent sign finds the records that contain it and no other', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/bookings');
			yield* edits(session, 'Reason');
			yield* type(session, 'Contains', '50 % off');
			yield* session.expect(button('Reason: contains "50 % off"')).toExist();
			expect(session.codes()).toEqual([first.id]);
			yield* type(session, 'Contains', '50');
			expect(session.codes()).toEqual([first.id, second.id]);
			yield* type(session, 'Contains', '');
			expect(addressOf(session)).toBe('/bookings');
		})
	));

test('a span whose end lies before its start stays at its field and out of the address', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/rooms');
			yield* edits(session, 'Coins per hour');
			yield* type(session, 'At least', '12');
			expect(addressOf(session)).toBe('/rooms?rate=12..');
			yield* type(session, 'At most', '9');
			yield* session.expect(alert).toHaveText('Enter 12 or more.');
			expect(addressOf(session)).toBe('/rooms?rate=12..');
			yield* type(session, 'At most', '15');
			yield* session.expect(alert).toBeAbsent();
			expect(addressOf(session)).toBe('/rooms?rate=12..15');
			yield* type(session, 'At most', 'many');
			yield* session.expect(alert).toExist();
			expect(addressOf(session)).toBe('/rooms?rate=12..15');
			yield* type(session, 'At most', '15');
			yield* session.expect(button('Coins per hour: 12 to 15')).toExist();
			yield* press(session, HtmlLocator.role('checkbox', { name: 'No coins per hour' }));
			const held = set.rooms.filter(({ rate }) => rate === null || (rate >= 12 && rate <= 15));
			yield* session.expect(Locator.text(`${held.length} rooms`)).toExist();
			yield* session.expect(button('Coins per hour: 12 to 15 or none')).toExist();
			yield* type(session, 'At most', '18');
			yield* session.expect(button('Coins per hour: 12 to 18 or none')).toExist();
		})
	));

test('a choice that may be empty offers "No ..." and "Has a value"', () =>
	run(
		Effect.gen(function* () {
			const { client, visit } = yield* openForms;
			const sent = yield* Effect.forEach(
				[
					['Louvre', 'ours'],
					['Prado', 'theirs'],
					['Uffizi', null]
				] as const,
				([museum, insurance]) =>
					client.CreateLoan({ id: museum, museum, due: null, exhibitId: null, insurance })
			);
			const atLeast = sent.flatMap(({ commits }) => commits);
			yield* client.LoanCount({ search: '', filters: {} }, { atLeast });
			const list = yield* visit('/loans');
			yield* list.pressButton('All insurances');
			expect(textsOf(list, HtmlLocator.role('option'))).toEqual([
				'No insurance',
				'Has a value',
				'Ours',
				'Theirs'
			]);
			yield* press(list, option('Ours'));
			yield* press(list, option('No insurance'));
			expect(addressOf(list)).toBe('/loans?insurance=ours&insurance=');
			yield* press(list, option('Has a value'));
			expect(addressOf(list)).toBe('/loans?insurance=..');
			yield* list.expect(button('Insurance: has a value')).toExist();
			expect(list.rows()).toHaveLength(2);
			yield* press(list, option('No insurance'));
			expect(addressOf(list)).toBe('/loans?insurance=');
			yield* press(list, option('Has a value'));
			yield* press(list, option('Theirs'));
			expect(addressOf(list)).toBe('/loans?insurance=theirs');
			expect(list.rows()).toHaveLength(1);
		})
	));

test('"Has a value" of a number takes the place of its span and of "No ..."', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/rooms?rate=12..15&rate=');
			const box = (name: string) => HtmlLocator.role('checkbox', { name });
			yield* press(session, button('Coins per hour: 12 to 15 or none'));
			yield* press(session, box('Has a value'));
			expect(addressOf(session)).toBe('/rooms?rate=..');
			yield* session.expect(field('At least')).toHaveValue('');
			yield* session.expect(box('No coins per hour')).toHaveAttribute('aria-checked', 'false');
			yield* press(session, box('No coins per hour'));
			expect(addressOf(session)).toBe('/rooms?rate=');
			yield* press(session, box('Has a value'));
			yield* type(session, 'At least', '12');
			expect(addressOf(session)).toBe('/rooms?rate=12..');
			yield* press(session, box('Has a value'));
			yield* press(session, box('Has a value'));
			expect(addressOf(session)).toBe('/rooms');
		})
	));

test('the filter by tags offers the words in use, and the one by several choices its labels', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs');
			const words = [
				...new Set(few.repairs.flatMap(({ tags, archived }) => (archived ? [] : tags)))
			];
			yield* edits(session, 'Tags');
			const offered = textsOf(session, HtmlLocator.role('option'));
			expect(offered.slice(0, 2)).toEqual(['No tags', 'Has a value']);
			expect(words).toEqual(expect.arrayContaining(offered.slice(2)));
			const [word = ''] = offered.slice(2);
			yield* press(session, option(word));
			yield* session.expect(button(`Tags: ${word}`)).toExist();
			expect(session.inputs('RepairPage').at(-1)).toMatchObject({ filters: { tags: [word] } });
			yield* edits(session, 'Trades');
			yield* press(session, option('Locks'));
			yield* press(session, option('No trades'));
			yield* session.expect(button('Trades: Locks or none')).toExist();
		})
	));

test('a person who picks the last 7 days gets seven days', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs');
			yield* edits(session, 'Due on');
			yield* press(session, button('Last 7 days'));
			const [, from = '', to = ''] = /due=([\d-]+)\.\.([\d-]+)$/.exec(addressOf(session)) ?? [];
			expect((Date.parse(to) - Date.parse(from)) / 86_400_000).toBe(6);
		})
	));

test('a value that a person takes away stays in the list until they are done', () =>
	run(
		Effect.gen(function* () {
			const beyond = { ...set.persons[0], id: '999', name: 'Zora Zander' };
			const { url } = yield* startDemo({
				...few,
				persons: [...set.persons, beyond],
				bookings: [{ ...first, personId: beyond.id }, ...few.bookings.slice(1)]
			} as typeof few);
			const session = yield* opened(url, `/bookings?personId=${beyond.id}`, {
				changed: {
					answered: (body, tag) =>
						tag === 'BookingOptions'
							? body.replace(
									`{"id":"${beyond.id}","name":"${beyond.name}"`,
									`{"id":"998","name":"Zoe"`
								)
							: body
				}
			});
			yield* press(session, button(`Person: ${beyond.name}`));
			yield* session.expect(option(nameOf(first.personId))).toExist();
			yield* press(session, option(beyond.name));
			expect(addressOf(session)).toBe('/bookings');
			yield* session.expect(option(beyond.name)).toHaveAttribute('aria-selected', 'false');
			yield* press(session, option(beyond.name));
			expect(addressOf(session)).toBe(`/bookings?personId=${beyond.id}`);
		})
	));

test('a filter asks again each time it opens, and shows the former choices until the answer', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* opened(url, '/bookings');
			const offered = HtmlLocator.role('option');
			yield* press(session, button('All rooms'));
			const former = textsOf(session, offered);
			expect(former).toContain(set.rooms[0]?.name);
			yield* press(session, button('All rooms'));
			yield* session.expect(offered).toBeAbsent();

			const attic = { roomId: 'attic', name: 'Attic', capacity: 2, icom: false, rate: null };
			const { commits: atLeast } = yield* client.AddRoom({ ...attic, notes: '' });
			yield* client.BookingOptions({}, { atLeast });
			yield* session.hold(['BookingOptions']);
			yield* session.click(button('All rooms'));
			expect(textsOf(session, offered)).toEqual(former);
			yield* session.answered;
			expect(textsOf(session, offered).toSorted()).toEqual([...former, 'Attic'].toSorted());
		})
	));

test('a word typed before the first answer stays in sight with the few choices that come', () =>
	run(
		Effect.gen(function* () {
			const rooms = set.rooms.slice(0, 3);
			const { url } = yield* startDemo({
				...few,
				rooms,
				bookings: few.bookings.filter(({ roomId }) => rooms.some(({ id }) => id === roomId))
			});
			const session = yield* opened(url, '/bookings');
			const search = HtmlLocator.role('combobox', { name: 'Room' });
			const unseen = Locator.inside(Locator.attr('class', 'sr-only'), search);
			const late = yield* session.delayNext('BookingOptions');
			yield* session.click(button('All rooms'));
			yield* session.type(search, 'nowhere');
			yield* late.release;
			yield* session.answered;
			expect(textsOf(session, HtmlLocator.role('option'))).toEqual([]);
			yield* session.expect(unseen).toBeAbsent();
			yield* session.expect(search).toHaveValue('nowhere');
			yield* session.type(search, '');
			expect(textsOf(session, HtmlLocator.role('option'))).toHaveLength(rooms.length);
			yield* session.expect(unseen).toExist();
		})
	));

test('the days that a person picks begin and end in their zone', () =>
	run(
		Effect.gen(function* () {
			vi.stubEnv('TZ', 'Europe/Berlin');
			const { client, visit } = yield* openForms;
			const sent = yield* Effect.forEach(
				[
					['Early', '2026-03-28T22:59:59.999Z'],
					['First', '2026-03-28T23:00:00Z'],
					['Last', '2026-03-29T21:59:59.999Z'],
					['Tomorrow', '2026-03-29T22:00:00Z'],
					['Never', null]
				] as const,
				([museum, due]) =>
					client.CreateLoan({ id: museum, museum, due: due && Date.parse(due), exhibitId: null })
			);
			const atLeast = sent.flatMap(({ commits }) => commits);
			yield* client.LoanCount({ search: '', filters: {} }, { atLeast });
			const list = yield* visit('/loans');
			const museums = () => list.rows().map((row) => /^[A-Z][a-z]+/.exec(row)?.[0]);
			yield* list.pressButton('Due back: any');
			yield* type(list, 'From', '2026-03-29');
			expect(museums()).toEqual(['First', 'Last', 'Tomorrow']);
			yield* type(list, 'To', '2026-03-28');
			yield* list.expect(alert).toHaveText('Choose 29 Mar 2026 or later.');
			expect(addressOf(list)).toBe('/loans?due=2026-03-29..');
			yield* type(list, 'To', '2026-03-29');
			expect(addressOf(list)).toBe('/loans?due=2026-03-29..2026-03-29');
			expect(museums()).toEqual(['First', 'Last']);
			yield* list.expect(button('Due back: 29 Mar 2026')).toExist();
			yield* press(list, HtmlLocator.role('checkbox', { name: 'No due back' }));
			expect(museums()).toEqual(['First', 'Last', 'Never']);
			yield* press(list, button(`Remove the filter Due back: 29 Mar 2026 or none`));
			expect(addressOf(list)).toBe('/loans');
		})
	));

test('today in a filter ends for each person at the clock on their wall', () =>
	run(
		Effect.gen(function* () {
			vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-03-29T11:00:00Z') });
			const { client, visit } = yield* openForms;
			const sent = yield* Effect.forEach(
				[
					['Early', '2026-03-28T22:30:00Z'],
					['Morning', '2026-03-29T09:59:00Z'],
					['Noon', '2026-03-29T10:30:00Z']
				] as const,
				([museum, due]) =>
					client.CreateLoan({ id: museum, museum, due: Date.parse(due), exhibitId: null })
			);
			const atLeast = sent.flatMap(({ commits }) => commits);
			yield* client.LoanCount({ search: '', filters: {} }, { atLeast });
			for (const [zone, today] of [
				['Europe/Berlin', ['Morning', 'Noon']],
				['Pacific/Kiritimati', ['Noon']]
			] as const) {
				vi.stubEnv('TZ', zone);
				const list = yield* visit('/loans?due=today');
				yield* list.expect(button('Due back: Today')).toExist();
				expect(
					list.rows().map((row) => /^[A-Z][a-z]+/.exec(row)?.[0]),
					zone
				).toEqual(today);
			}
		})
	));

test('a country is chosen by its name in the language of the page', () =>
	run(
		Effect.gen(function* () {
			const { client, visit } = yield* openForms;
			const sent = yield* Effect.forEach(['JP', 'DE'], (country) =>
				client.CreateStand({
					id: country,
					name: { en: `Stand ${country}`, de: '', fr: '' },
					slug: `stand-${country.toLowerCase()}`,
					page: null,
					contact: 'ada@stands.example',
					country,
					fee: 1,
					layout: { en: '{}', de: '', fr: '' }
				})
			);
			const atLeast = sent.flatMap(({ commits }) => commits);
			yield* client.StandCount({ search: '', filters: {} }, { atLeast });
			const list = yield* visit('/stands');
			expect(list.rows()).toHaveLength(2);
			yield* list.pressButton('All countries');
			const typed = HtmlLocator.role('combobox', { name: 'Country' });
			yield* list.type(typed, 'turkiye');
			yield* list.expect(option('Türkiye')).toExist();
			yield* list.expect(option('Japan')).toBeAbsent();
			yield* list.type(typed, 'japan');
			yield* press(list, option('Japan'));
			expect(addressOf(list)).toBe('/stands?country=JP');
			expect(list.rows()).toHaveLength(1);
			yield* list.pressButton('Remove the filter Country: Japan');
			expect(list.rows()).toHaveLength(2);
		})
	));

test('two values of one filter are words in a short list, and one value is a choice again', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/parts?internal=true&internal=false');
			yield* press(session, button('Internal: Yes or No'));
			yield* press(session, option('No'));
			expect(addressOf(session)).toBe('/parts?internal=true');
			yield* press(session, button('Internal: Yes'));
			yield* session
				.expect(HtmlLocator.role('combobox', { name: 'Internal' }))
				.toHaveText('Internal: yes');
		})
	));

test('Clear all takes every filter away and keeps the search', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const { roomId, personId, teamId } = first;
			const address = `/bookings?search=a&status=requested&roomId=${roomId}&personId=${personId}&end=upcoming&reason=a`;
			const session = yield* opened(url, `${address}&teamId=${teamId}`);
			yield* press(session, button('2 more'));
			yield* session.expect(button('Fewer')).toHaveAttribute('aria-expanded', 'true');
			yield* press(session, button('Clear all'));
			expect(addressOf(session)).toBe('/bookings?search=a');
			yield* session
				.expect(HtmlLocator.role('button', { name: /^Remove the filter/ }))
				.toBeAbsent();
		})
	));

test('the key F opens the filters behind the button, and a field keeps the letter', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/bookings');
			yield* session.focus(searchField);
			yield* session.play.press('f', { code: 'KeyF' });
			yield* session.play.expectIgnored();
			yield* session.blur(searchField);
			yield* session.play.press('f', { code: 'KeyF' });
			yield* session.answered;
			yield* session.expect(editor('Filters')).toExist();
			const small = yield* opened(url, '/parts');
			yield* small.expect(button('Filter')).toBeAbsent();
		})
	));

test('a person from whom a field is hidden meets no filter by it and no name of it', () =>
	run(
		Effect.gen(function* () {
			const closed = {
				hidden: ({ person }: { person: { role: string } }) => person.role !== 'office'
			};
			Object.assign(Object.getPrototypeOf(Rooms), { access: { icom: closed, type: closed } });
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs?roomId=1', { person: RECEPTION });
			yield* session.follow('/rooms?icom=true&type=lab');
			yield* session.answered;
			for (const title of ['Intercom', 'Type'])
				yield* session.expect(Locator.text(title, { exact: false })).toBeAbsent();
			expect(
				textsOf(session, HtmlLocator.role('button', { name: /^(Intercom|Type|Clear)/ }))
			).toEqual([]);
			const office = yield* opened(url, '/rooms');
			yield* office.expect(button('Filter')).toExist();
			yield* office.expect(button('Intercom: any')).toExist();
			const three = yield* opened(url, '/rooms', { person: RECEPTION });
			yield* three.expect(button('Filter')).toBeAbsent();
			const bare = yield* startDemo({ ...few, rooms: [], bookings: [], repairs: [] });
			const none = yield* opened(bare.url, '/rooms?icom=true', { person: RECEPTION });
			yield* none.expect(Locator.text('No rooms.')).toExist();
		})
	));
