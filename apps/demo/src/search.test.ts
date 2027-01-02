import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { PanelSource, type SearchAnswer } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { CurrentPerson, holds, MayOpenRooms } from './acting.ts';
import { generateFixtures } from './fixtures.ts';
import { DemoSources, pagesWith } from './pages.ts';
import { persons } from './persons.ts';
import { button, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';
import { readsWith, sourceOf } from './testing/street.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.repairs as [(typeof set.repairs)[number]];
const repair = (id: string, title: string, changed: Partial<typeof first> = {}) => ({
	...first,
	id,
	title,
	internal: false,
	archived: false,
	...changed
});
const few = {
	...set,
	bookings: set.bookings.slice(0, 40),
	repairs: [
		repair('seen', 'Zeppelin mast bent'),
		repair('secret', 'Zeppelin safe code', { internal: true }),
		repair('old', 'Zeppelin hangar gone', { archived: true })
	]
};
const personIn = (role: string) => persons.find((person) => person.role === role)?.id ?? '';
const roomNamed = (id: string | undefined) => set.rooms.find((room) => room.id === id)?.name ?? '';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const field = HtmlLocator.role('combobox', { name: 'Search' });
const option = HtmlLocator.role('option');
const text = (node: Parameters<typeof Locator.textOf>[0]) =>
	Locator.textOf(node).replace(/\s+/g, ' ').trim();
const options = (session: Session) => session.root.all(option).map(text);
const inGroup = (session: Session, name: string) =>
	session.root.all(Locator.inside(HtmlLocator.role('group', { name }), option)).map(text);
const status = (session: Session) =>
	session.root
		.all(Locator.inside(HtmlLocator.role('dialog'), HtmlLocator.role('status')))
		.map(text)
		.join('');
const hrefs = (session: Session, where: Parameters<typeof Locator.inside>[0]) =>
	session.root
		.all(Locator.inside(where, Locator.tag('a')))
		.flatMap((node) => ('attrs' in node ? [String(node.attrs?.['href'])] : []));

const openSearch = Effect.fnUntraced(function* (session: Session) {
	yield* session.answered;
	yield* session.click(button('Search everything'));
	yield* session.answered;
	yield* session.expect(field).toExist();
});
const search = (session: Session, typed: string) =>
	Effect.gen(function* () {
		yield* session.type(field, typed);
		yield* session.wait('300 millis');
		yield* session.answered;
	});

const found = (resource: string, ...titles: readonly string[]): SearchAnswer => ({
	groups: [
		{
			resource,
			count: titles.length,
			hits: titles.map((title) => ({ id: title, title, record: {}, labels: {} }))
		}
	],
	unanswered: []
});

type Asked = Parameters<NonNullable<PanelSource['Service']['search']>['find']>[0];

const openWith = Effect.fnUntraced(function* (
	answer: (asked: Asked) => Effect.Effect<SearchAnswer, { readonly _tag: string }>
) {
	const asked: Asked[] = [];
	const stub = Layer.succeed(PanelSource, {
		search: {
			resources: [
				'Bookings',
				'Rooms',
				'Repairs',
				'Parts',
				'Locations',
				'Accounts',
				'Checklists',
				'Firms',
				'Quotes'
			],
			find: (question) =>
				Effect.suspend(() => {
					asked.push(question);
					return answer(question);
				})
		}
	});
	const demo = yield* startDemo(few);
	const session = yield* visit(demo.url, {
		url: '/house-rules',
		measured: true,
		views: pagesWith({}, Layer.merge(DemoSources, stub))
	});
	yield* openSearch(session);
	return { session, asked };
});

const openDemo = Effect.fnUntraced(function* (role: string, url = '/house-rules', held = few) {
	const demo = yield* startDemo(held);
	const session = yield* visit(demo.url, { url, person: personIn(role), measured: true });
	yield* openSearch(session);
	const heard = () => demo.traffic.map(({ answered }) => answered).join('\n');
	return { session, heard };
});

const Call = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	city: Schema.String,
	day: Schema.Int
});
class Calls extends Admin.Resource('Calls', {
	schema: Call,
	right: MayOpenRooms,
	reads: readsWith(MayOpenRooms),
	title: 'name',
	search: ['name', 'city'],
	list: ['name', 'day'],
	sorts: ['name', 'day'],
	sort: { by: 'day', descending: true }
}) {}
class CallAdmin extends Admin.Panel('CallAdmin', {
	serves: { commands: [] },
	resources: [Calls]
}) {}

const openCalls = Effect.fnUntraced(function* (calls: ReadonlyArray<typeof Call.Type>) {
	const views = pagesOf(CallAdmin, {
		title: 'Calls',
		fieldTypes,
		sources: Layer.succeed(queriesOf(Calls).Source, {
			...sourceOf('Calls', calls, []),
			list: ({ sort, take }) =>
				Effect.succeed({
					entries: calls
						.toSorted((a, b) => (sort.descending ? b.day - a.day : a.day - b.day))
						.slice(0, take)
						.map((record) => ({ record, labels: {}, available: {} })),
					previous: null,
					next: null
				})
		}),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: '' })
	});
	const session = yield* visit('', { url: '/calls', measured: true, views });
	yield* openSearch(session);
	return session;
});

describe('what a person types', () => {
	test('a person who types without a pause asks once, with the last text', () =>
		run(
			Effect.gen(function* () {
				const { session, asked } = yield* openWith(({ term }) =>
					Effect.succeed(found('Rooms', term))
				);
				for (const typed of ['at', 'atr', 'atri', 'atrium ']) {
					yield* session.type(field, typed);
					yield* session.wait('1 millis');
				}
				expect(asked).toEqual([]);
				yield* session.wait('300 millis');
				yield* session.answered;
				expect(asked).toEqual([{ term: 'atrium', only: null }]);
				expect(inGroup(session, 'Rooms')).toEqual(['atrium']);
				expect(status(session)).toBe('1 match');
			})
		));

	test('one letter asks nothing and shows no record, also after an answer', () =>
		run(
			Effect.gen(function* () {
				const { session, asked } = yield* openWith(({ term }) =>
					Effect.succeed(found('Rooms', term))
				);
				yield* search(session, ' z ');
				yield* session.expect(Locator.text('Two letters will search the records.')).toExist();
				yield* search(session, 'zz');
				expect(options(session)).toEqual(['zz']);
				yield* search(session, 'z');
				expect(asked).toHaveLength(1);
				expect(options(session)).toEqual([]);
			})
		));

	test('an old answer that comes late never replaces the new one', () =>
		run(
			Effect.gen(function* () {
				const late = yield* Deferred.make<void>();
				const { session, asked } = yield* openWith(({ term }) =>
					Effect.succeed(found('Rooms', `${term} hall`)).pipe(
						Effect.tap(() => (term === 'old' ? Deferred.await(late) : Effect.void)),
						Effect.uninterruptible
					)
				);
				yield* session.type(field, 'old');
				yield* session.wait('300 millis');
				expect(status(session)).toBe('Searching...');
				yield* session.type(field, 'fresh');
				yield* session.wait('300 millis');
				yield* Deferred.succeed(late, undefined);
				yield* session.answered;
				expect(asked.map(({ term }) => term)).toEqual(['old', 'fresh']);
				expect(inGroup(session, 'Rooms')).toEqual(['fresh hall']);
			})
		));

	test('while the next answer is on its way, the last one stays and cannot be chosen by a key', () =>
		run(
			Effect.gen(function* () {
				const rooms = {
					resource: 'Rooms',
					count: 40,
					hits: ['a', 'b', 'c'].map((id) => ({
						id,
						title: id === 'c' ? null : `Atrium ${id}`,
						record: {},
						labels: {}
					}))
				};
				const { session } = yield* openWith(({ term }) =>
					term === 'atrium' ? Effect.never : Effect.succeed({ groups: [rooms], unanswered: [] })
				);
				const chosen = Locator.and(option, Locator.not(Locator.attr('aria-disabled', 'true')));
				yield* search(session, 'atr');
				expect(session.root.all(chosen)).toHaveLength(4);
				yield* session.type(field, 'atrium');
				yield* session.wait('300 millis');
				expect(options(session)).toEqual(['Atrium a', 'Atrium b', 'c', 'Show all 40 rooms']);
				expect(session.root.all(chosen)).toEqual([]);
				expect(hrefs(session, option)).toEqual([
					'/rooms/a',
					'/rooms/b',
					'/rooms/c',
					'/rooms?search=atr'
				]);
			})
		));

	test('a list with a title that begins with the text stands first', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openWith(() =>
					Effect.succeed({
						groups: [
							...found('Rooms', 'The atrium').groups,
							...found('Repairs', 'Atrium door').groups
						],
						unanswered: []
					})
				);
				yield* search(session, 'atrium');
				expect(options(session)).toEqual(['Atrium door', 'The atrium']);
			})
		));

	test('a list whose title begins with the text stands first, with and without its marks', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openWith(() =>
					Effect.succeed({
						groups: [
							...found('Rooms', 'Alte Straße').groups,
							...found('Repairs', 'Straßenlampe').groups
						],
						unanswered: []
					})
				);
				yield* search(session, 'strasse');
				expect(options(session)).toEqual(['Straßenlampe', 'Alte Straße']);
			})
		));

	test('the line of a record marks the letters that a person found, also when they typed others', () =>
		run(
			Effect.gen(function* () {
				const rooms = set.rooms.map((room) =>
					room.id === first.roomId ? { ...room, name: 'Große Straße 5' } : room
				);
				const { session } = yield* openDemo('office', '/house-rules', { ...few, rooms });
				for (const typed of ['strasse', 'STRASSE', 'Straße']) {
					yield* search(session, typed);
					const marked = Locator.inside(
						HtmlLocator.role('group', { name: 'Repairs' }),
						Locator.attr('class', 'font-medium text-foreground')
					);
					expect(session.root.all(marked).map(text)).toContain('Straße');
				}
			})
		));

	test('a page and an action are found by their letters, whatever marks a person types', () =>
		run(
			Effect.gen(function* () {
				const repairs = [repair('door', 'Große Tür klemmt')];
				const { session } = yield* openDemo('office', '/repairs/door', { ...few, repairs });
				yield* search(session, 'höuse rulés');
				expect(options(session)[0]).toMatch(/^House rules/);
				yield* search(session, 'edit grosse tur');
				expect(options(session)[0]).toMatch(/^Edit Große Tür klemmt/);
			})
		));

	test('a text without a match says so and names the text', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openWith(() => Effect.succeed({ groups: [], unanswered: [] }));
				yield* search(session, 'Brmble');
				yield* session.expect(Locator.text('No match for "Brmble"')).toExist();
				yield* session.type(field, '');
				yield* session.expect(Locator.text('No match for "Brmble"', { exact: false })).toBeAbsent();
			})
		));
});

describe('a server that has trouble', () => {
	test('a list that is late is asked alone, and a person tries only this list again', () =>
		run(
			Effect.gen(function* () {
				let isBack = false;
				const { session, asked } = yield* openWith(({ only }) => {
					if (only === null)
						return Effect.succeed({ ...found('Rooms', 'atrium'), unanswered: ['Repairs'] });
					return Effect.succeed(
						isBack ? found('Repairs', 'atrium door') : { groups: [], unanswered: ['Repairs'] }
					);
				});
				yield* search(session, 'atrium');
				expect(options(session)).toEqual(['atrium', 'Repairs did not answer. Try again']);
				expect(status(session)).toBe('1 match, Repairs did not answer');
				isBack = true;
				yield* session.click(Locator.text('Try again'));
				yield* session.answered;
				expect(options(session)).toEqual(['atrium', 'atrium door']);
				expect(asked).toEqual([
					{ term: 'atrium', only: null },
					{ term: 'atrium', only: 'Repairs' },
					{ term: 'atrium', only: 'Repairs' }
				]);
			})
		));

	test('a list on its way is named beside the records of the others', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openWith(({ only }) =>
					only === null
						? Effect.succeed({ ...found('Rooms', 'atrium'), unanswered: ['Repairs'] })
						: Effect.never
				);
				yield* session.type(field, 'atrium');
				yield* session.wait('300 millis');
				yield* session.progressed;
				expect(options(session)).toEqual(['atrium', 'Searching Repairs...']);
				expect(status(session)).toBe('1 match, still searching Repairs');
			})
		));

	test('nobody reads that nothing matches while a list left no answer', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openWith(() =>
					Effect.succeed({ groups: [], unanswered: ['Repairs'] })
				);
				yield* search(session, 'brmble');
				expect(options(session)).toEqual(['Repairs did not answer. Try again']);
				yield* session.expect(Locator.text('No match for "brmble"', { exact: false })).toBeAbsent();
			})
		));

	test('a server without an answer is asked again until it has one', () =>
		run(
			Effect.gen(function* () {
				let isBack = false;
				const { session } = yield* openWith(({ term }) =>
					isBack ? Effect.succeed(found('Rooms', term)) : Effect.fail({ _tag: 'Unknown' })
				);
				yield* search(session, 'atrium');
				expect(status(session)).toBe('No answer from the server, asking again...');
				isBack = true;
				yield* session.wait('2 seconds');
				yield* session.answered;
				expect(options(session)).toEqual(['atrium']);
			})
		));
});

describe('what a person finds', () => {
	test('a person finds only the repairs that they see, and the answer names no other', () =>
		run(
			Effect.gen(function* () {
				const office = yield* openDemo('office');
				yield* search(office.session, 'zeppelin');
				expect(inGroup(office.session, 'Repairs')).toEqual([
					expect.stringMatching(/^Zeppelin mast bent/),
					expect.stringMatching(/^Zeppelin safe code/)
				]);
				const reception = yield* openDemo('reception');
				yield* search(reception.session, 'zeppelin');
				expect(hrefs(reception.session, option)).toEqual(['/repairs/seen']);
				expect(reception.heard()).toContain('Zeppelin mast bent');
				expect(reception.heard()).not.toMatch(/safe code|secret|hangar/);
			})
		));

	test('a list with a source of its own is searched too, for a person who may open it', () =>
		run(
			Effect.gen(function* () {
				const name = roomNamed(few.bookings[0]?.roomId);
				const office = yield* openDemo('office');
				yield* search(office.session, name);
				expect(inGroup(office.session, 'Bookings')[0]).toMatch(new RegExp(`^BK-\\d+ .*${name}`));
				expect(inGroup(office.session, 'Rooms')[0]).toContain(name);
				const porter = yield* openDemo('porter');
				yield* search(porter.session, name);
				yield* porter.session.expect(Locator.text(`No match for "${name}"`)).toExist();
				expect(porter.heard()).not.toMatch(/Bookings|Rooms|Repairs/);
				expect(porter.session.inputs('BookingPage')).toEqual([]);
			})
		));

	test('a list that opens with the newest shows its newest records', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openCalls(
					Array.from({ length: 9 }, (_, index) => ({
						id: `call-${index}`,
						name: `Call of day ${index + 1}`,
						city: 'Köln',
						day: index + 1
					}))
				);
				yield* search(session, 'call');
				expect(inGroup(session, 'Calls').slice(0, 3)).toEqual([
					expect.stringContaining('Call of day 9'),
					expect.stringContaining('Call of day 8'),
					expect.stringContaining('Call of day 7')
				]);
			})
		));

	test('a record found by a field outside its line tells this field first, also without its marks', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openCalls([{ id: 'a', name: 'Ada', city: 'Köln', day: 7 }]);
				for (const typed of ['köln', 'koln']) {
					yield* search(session, typed);
					expect(inGroup(session, 'Calls')[0]).toMatch(/^Ada Köln, Day 7/);
				}
			})
		));

	test('a record found by words of its title and another field tells both, and marks each word of the line', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openCalls([{ id: 'a', name: 'Ada', city: 'Köln Mitte', day: 7 }]);
				yield* search(session, 'mitte ada koln');
				expect(inGroup(session, 'Calls')[0]).toMatch(/^Ada Köln Mitte, Day 7/);
				const marked = Locator.inside(
					HtmlLocator.role('group', { name: 'Calls' }),
					Locator.attr('class', 'font-medium text-foreground')
				);
				expect(session.root.all(marked).map(text)).toEqual(['Köln', 'Mitte']);
			})
		));

	test('a list of its own puts the whole text before its words, and the beginning of a title first', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openCalls([
					{ id: 'a', name: 'Ash Arlo', city: '', day: 9 },
					{ id: 'b', name: 'Bea', city: 'Mr Arlo Ash', day: 8 },
					{ id: 'c', name: 'Arlo Ashdown', city: '', day: 7 }
				]);
				yield* search(session, 'arlo ash');
				expect(inGroup(session, 'Calls').slice(0, 3)).toEqual([
					expect.stringMatching(/^Arlo Ashdown/),
					expect.stringMatching(/^Bea Mr Arlo Ash/),
					expect.stringMatching(/^Ash Arlo/)
				]);
			})
		));

	test('a record tells its state and the names of others beside its title', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openDemo('office');
				yield* search(session, 'zeppelin mast');
				const [row = ''] = inGroup(session, 'Repairs');
				expect(row).toContain(roomNamed(first.roomId));
				const open = set.rooms.find(({ status }) => status === 'open')?.name ?? '';
				yield* search(session, open);
				expect(inGroup(session, 'Rooms')[0]).toMatch(new RegExp(`^${open} .*Open$`));
			})
		));

	test('the link to all matches opens the list with as many rows', () =>
		run(
			Effect.gen(function* () {
				const roomId = set.bookings[0]?.roomId;
				const bookings = set.bookings.filter((each) => each.roomId === roomId);
				const { session } = yield* openDemo('office', '/house-rules', { ...few, bookings });
				yield* search(session, roomNamed(roomId));
				const all = `Show all ${bookings.length} bookings`;
				expect(options(session)).toContain(all);
				const href = hrefs(session, option).find((each) => each.startsWith('/bookings?')) ?? '';
				yield* session.click(HtmlLocator.role('link', { name: all }));
				yield* session.expect(field).toBeAbsent();
				yield* session.follow(href);
				yield* session.answered;
				yield* session.expect(Locator.text(`${bookings.length} bookings`)).toExist();
			})
		));
});

describe('pages and actions', () => {
	test('each page of the menu stands in the search before a person types, and answers to its name', () =>
		run(
			Effect.gen(function* () {
				for (const role of ['office', 'reception', 'porter']) {
					const { session } = yield* openDemo(role);
					const menu = HtmlLocator.role('navigation', { name: 'Menu' });
					const pages = hrefs(session, HtmlLocator.role('group', { name: 'Pages' }));
					const inMenu = pages.filter((href) => !['/quotes', '/firms'].includes(href));
					expect(inMenu.toSorted()).toEqual([...new Set(hrefs(session, menu))].toSorted());
				}
				const { session } = yield* openDemo('office');
				yield* session.type(field, 'rules house');
				expect(options(session)).toEqual([expect.stringMatching(/^House rules/)]);
			})
		));

	test('the actions of a record stand first, name it, and leave out what cannot run', () =>
		run(
			Effect.gen(function* () {
				const booking = few.bookings.find(({ status }) => status === 'requested');
				const { session } = yield* openDemo('office', `/bookings/${booking?.id}`);
				const name = session.root.all(HtmlLocator.role('heading', { level: 1 })).map(text)[0];
				const onPage = session.root
					.all(
						Locator.inside(HtmlLocator.role('group', { name: 'Actions' }), Locator.tag('button'))
					)
					.filter((node) => !('attrs' in node && node.attrs?.['aria-disabled'] === 'true'))
					.map(text)
					.filter(Boolean);
				const offered = inGroup(session, 'On this booking');
				expect(offered.length).toBeGreaterThan(2);
				expect(offered.map((each) => each.split(` ${name}`)[0]).toSorted()).toEqual(
					onPage.toSorted()
				);
				yield* session.type(field, `confirm ${name}`);
				expect(options(session)).toEqual([`Confirm ${name} Will open the form here`]);
			})
		));

	test('a person reads before the press that a record with a name elsewhere asks first', () =>
		run(
			Effect.gen(function* () {
				for (const [path, says] of [
					['/locations/1', 'Will ask first when a record names it'],
					['/repairs/seen', 'Will ask first when a record names it'],
					[`/firms/${set.firms[0]?.id}`, 'Will ask first when a record names it'],
					[`/checklists/${set.checklists[0]?.id}`, 'Will run at once']
				] as const) {
					const { session } = yield* openDemo('office', path);
					yield* session.type(field, 'archive');
					expect(options(session)[0]).toMatch(new RegExp(`^Archive .* ${says}$`));
				}
			})
		));

	test('a room that nobody can close now is not offered to be closed', () =>
		run(
			Effect.gen(function* () {
				for (const rings of [true, false]) {
					const room = set.rooms.find(({ icom, status }) => icom === rings && status === 'open');
					const { session } = yield* openDemo('office', `/rooms/${room?.id}`);
					expect(inGroup(session, 'On this room').length).toBeGreaterThan(0);
					yield* session.type(field, 'close room');
					expect(options(session)).toEqual(
						rings ? [] : [`Close ${room?.name} Will open the form here`]
					);
				}
			})
		));

	test('a person copies the record of the page from the search', () =>
		run(
			Effect.gen(function* () {
				const [location] = set.locations;
				const { session } = yield* openDemo('office', `/locations/${location?.id}`);
				yield* session.type(field, 'duplicate');
				expect(options(session)).toEqual([`Duplicate ${location?.name} Will open the form here`]);
				expect(hrefs(session, option)).toEqual([`/locations/new?copy-of=${location?.id}`]);
			})
		));

	test('a person without the right to create finds no copy in the search', () =>
		run(
			Effect.gen(function* () {
				const [room] = set.rooms;
				for (const [role, found] of [
					['office', [`Duplicate ${room?.name} Will open the form here`]],
					['reception', []]
				] as const) {
					const { session } = yield* openDemo(role, `/rooms/${room?.id}`);
					yield* session.type(field, 'duplicate');
					expect(options(session)).toEqual(found);
				}
			})
		));

	test('the actions of a list stand first, and those of another list lead to it', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openDemo('office', '/rooms');
				expect(inGroup(session, 'On this list')).toEqual([
					'New room Will open the form',
					'Calendar link Will open the form',
					'Website (opens in a new tab)'
				]);
				yield* session.type(field, 'new repair');
				expect(hrefs(session, option)).toEqual(['/repairs/new']);
				const other = yield* openDemo('office', '/repairs');
				yield* other.session.type(field, 'calendar link');
				expect(options(other.session)).toEqual(['Calendar link Will open the list of rooms first']);
				expect(hrefs(other.session, option)).toEqual(['/rooms']);
			})
		));

	test('a lens is found by its title and names the list it belongs to', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openDemo('office', '/repairs');
				yield* session.type(field, 'archived by me');
				expect(options(session)).toEqual(['Archived by me Lens of Repairs']);
				const [href = ''] = hrefs(session, option);
				yield* session.follow(href);
				yield* session.answered;
				yield* session.expect(HtmlLocator.role('heading', { name: 'Archived by me' })).toExist();
				const onLens = yield* openDemo('office', href);
				yield* onLens.session.type(field, 'new repair');
				expect(hrefs(onLens.session, option)).toEqual(['/repairs/new']);
			})
		));

	test('a person with both rights finds the requests, and one of the two finds only the own lists', () =>
		run(
			Effect.gen(function* () {
				for (const role of ['office', 'reception']) {
					const { session } = yield* openDemo(role);
					yield* session.type(field, 'requests');
					expect(options(session)).toEqual(['Requests Lens of Rooms']);
					expect(hrefs(session, option)).toEqual(['/requests']);
				}
				for (const [role, list] of [
					['caretaker', '/rooms'],
					['member', '/bookings']
				] as const) {
					const { session } = yield* openDemo(role);
					expect(hrefs(session, HtmlLocator.role('group', { name: 'Pages' }))).toContain(list);
					yield* session.type(field, 'requests');
					expect(options(session)).toEqual([]);
				}
			})
		));

	test('a person without the right to an action does not find it', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openDemo('reception', '/rooms');
				yield* session.type(field, 'new room');
				expect(options(session)).toEqual([]);
				const porter = yield* openDemo('porter');
				yield* porter.session.type(field, 'new');
				expect(options(porter.session)).toEqual([]);
			})
		));

	test('an action opens its form, and while the form is open the search offers no action of the page', () =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openDemo('office', '/rooms');
				yield* session.type(field, 'calendar link');
				yield* session.click(option);
				yield* session.answered;
				yield* session.expect(HtmlLocator.role('dialog', { name: 'Calendar link' })).toExist();
				yield* openSearch(session);
				expect(inGroup(session, 'On this list')).toEqual([]);
				expect(inGroup(session, 'Pages')).not.toEqual([]);
			})
		));
});
