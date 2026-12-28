import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { PanelSource, type SearchAnswer } from '#repo/core/internal';
import { generateFixtures } from './fixtures.ts';
import { persons } from './persons.ts';
import { button, visit } from './testing/app.ts';
import { searchWith } from './testing/search.ts';
import { startDemo } from './testing/server.ts';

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

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
const box = HtmlLocator.label('Search everything');
const status = (session: Session) => session.root.all(Locator.tag('output')).map(Locator.textOf);
const groups = (session: Session) => session.root.all(Locator.tag('li')).map(Locator.textOf);
const buttons = (session: Session) => session.root.all(Locator.tag('button')).map(Locator.textOf);
const linksOf = (session: Session) =>
	session.root
		.all(Locator.tag('a'))
		.flatMap((node) => ('attrs' in node ? [String(node.attrs?.['href'])] : []));
const search = (session: Session, text: string) =>
	Effect.gen(function* () {
		yield* session.type(box, text);
		yield* session.wait('300 millis');
		yield* session.answered;
	});

const found = (resource: string, ...titles: readonly string[]): SearchAnswer => ({
	groups: [{ resource, count: titles.length, hits: titles.map((title) => ({ id: title, title })) }],
	unanswered: []
});

const everything = ['Bookings', 'Rooms', 'Repairs', 'Parts', 'Locations'];

type Asked = Parameters<NonNullable<PanelSource['Service']['search']>['find']>[0];

const openWith = Effect.fnUntraced(function* (
	answer: (asked: Asked) => Effect.Effect<SearchAnswer, { readonly _tag: string }>
) {
	const asked: Asked[] = [];
	const session = yield* visit('http://unused', {
		url: '/',
		views: searchWith(
			Layer.succeed(PanelSource, {
				search: {
					resources: everything,
					find: (question) =>
						Effect.suspend(() => {
							asked.push(question);
							return answer(question);
						})
				}
			})
		)
	});
	yield* session.answered;
	return { session, asked };
});

const openDemo = Effect.fnUntraced(function* (role: string) {
	const demo = yield* startDemo(few);
	const session = yield* visit(demo.url, { url: '/', person: personIn(role), views: searchWith() });
	yield* session.answered;
	const heard = () => demo.traffic.map(({ answered }) => answered).join('\n');
	return { session, heard };
});

describe('the search over all resources', () => {
	test('a person who types without a pause asks once, with the last text', () =>
		run(
			Effect.gen(function* () {
				const { session, asked } = yield* openWith(({ term }) =>
					Effect.succeed(found('Rooms', term))
				);
				for (const text of ['at', 'atr', 'atri', 'atrium ']) {
					yield* session.type(box, text);
					yield* session.wait('1 millis');
				}
				expect(asked).toEqual([]);
				yield* session.wait('300 millis');
				yield* session.answered;
				expect(asked).toEqual([{ term: 'atrium', only: null }]);
				expect(groups(session)).toEqual(['Rooms 1: atrium; ']);
			})
		));

	test('one letter asks nothing and shows nothing, also after an answer', () =>
		run(
			Effect.gen(function* () {
				const { session, asked } = yield* openWith(({ term }) =>
					Effect.succeed(found('Rooms', term))
				);
				yield* search(session, ' a ');
				expect(status(session)).toEqual(['idle']);
				yield* search(session, 'at');
				yield* search(session, 'a');
				expect(asked).toHaveLength(1);
				expect(status(session)).toEqual(['idle']);
				expect(groups(session)).toEqual([]);
			})
		));

	test('an old answer that comes late never replaces the new one', () =>
		run(
			Effect.gen(function* () {
				const late = yield* Deferred.make<void>();
				const { session, asked } = yield* openWith(({ term }) =>
					Effect.succeed(found('Rooms', `${term} room`)).pipe(
						Effect.tap(() => (term === 'old' ? Deferred.await(late) : Effect.void)),
						Effect.uninterruptible
					)
				);
				yield* session.type(box, 'old');
				yield* session.wait('300 millis');
				expect(status(session)).toEqual(['asking old']);
				yield* session.type(box, 'new');
				yield* session.wait('300 millis');
				yield* Deferred.succeed(late, undefined);
				yield* session.answered;
				expect(asked.map(({ term }) => term)).toEqual(['old', 'new']);
				expect(status(session)).toEqual(['answered new']);
				expect(groups(session)).toEqual(['Rooms 1: new room; ']);
			})
		));

	test('while the next answer is on its way, the last one stays with its own text', () =>
		run(
			Effect.gen(function* () {
				const rooms = {
					resource: 'Rooms',
					count: 40,
					hits: ['a', 'b', 'c'].map((id) => ({ id, title: id === 'c' ? null : `Atrium ${id}` }))
				};
				const { session } = yield* openWith(({ term }) =>
					term === 'atrium' ? Effect.never : Effect.succeed({ groups: [rooms], unanswered: [] })
				);
				yield* search(session, 'atr');
				yield* session.type(box, 'atrium');
				yield* session.wait('300 millis');
				expect(status(session)).toEqual(['asking atr']);
				expect(groups(session)).toEqual(['Rooms 40: Atrium a; Atrium b; c; Show all 40 rooms']);
				expect(linksOf(session)).toEqual(['/rooms/a', '/rooms/b', '/rooms/c', '/rooms?search=atr']);
			})
		));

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
				expect(groups(session)).toEqual(['Rooms 1: atrium; ']);
				expect(buttons(session)).toEqual(['Try Repairs again']);
				isBack = true;
				yield* session.click(button('Try Repairs again'));
				yield* session.answered;
				expect(groups(session)).toEqual(['Rooms 1: atrium; ', 'Repairs 1: atrium door; ']);
				expect(buttons(session)).toEqual([]);
				expect(asked).toEqual([
					{ term: 'atrium', only: null },
					{ term: 'atrium', only: 'Repairs' },
					{ term: 'atrium', only: 'Repairs' }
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
				expect(groups(session)).toEqual(['Repairs 1: Atrium door; ', 'Rooms 1: The atrium; ']);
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
				expect(status(session)).toEqual(['failed atrium']);
				isBack = true;
				yield* session.wait('2 seconds');
				yield* session.answered;
				expect(status(session)).toEqual(['answered atrium']);
			})
		));

	test('a person finds only the repairs that they see, and the answer names no other', () =>
		run(
			Effect.gen(function* () {
				const office = yield* openDemo('office');
				yield* search(office.session, 'zeppelin');
				expect(groups(office.session)).toEqual([
					'Repairs 2: Zeppelin mast bent; Zeppelin safe code; '
				]);
				const reception = yield* openDemo('reception');
				yield* search(reception.session, 'zeppelin');
				expect(groups(reception.session)).toEqual(['Repairs 1: Zeppelin mast bent; ']);
				expect(linksOf(reception.session)).toEqual(['/repairs/seen']);
				expect(reception.heard()).toContain('Zeppelin mast bent');
				expect(reception.heard()).not.toMatch(/safe code|secret|hangar/);
			})
		));

	test('a list with a source of its own is searched too, for a person who may open it', () =>
		run(
			Effect.gen(function* () {
				const room = few.bookings.map(({ roomId }) => roomId)[0];
				const name = set.rooms.find(({ id }) => id === room)?.name ?? '';
				const office = yield* openDemo('office');
				yield* search(office.session, name);
				expect(groups(office.session).filter((text) => text.startsWith('Bookings'))).toHaveLength(
					1
				);
				expect(groups(office.session).filter((text) => text.startsWith('Rooms'))).toHaveLength(1);
				const porter = yield* openDemo('porter');
				yield* search(porter.session, name);
				expect(status(porter.session)).toEqual([`answered ${name}`]);
				expect(groups(porter.session)).toEqual([]);
				expect(buttons(porter.session)).toEqual([]);
				expect(porter.heard()).not.toMatch(/Bookings|Rooms|Repairs/);
				expect(porter.session.inputs('BookingPage')).toEqual([]);
			})
		));
});
