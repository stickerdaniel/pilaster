import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf, type ViewsOf } from '#repo/ui';
import { CurrentPerson, holds, MayChangeRooms, MayOpenRooms } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { visit } from './testing/app.ts';
import { readsWith, sourceOf } from './testing/street.ts';

const OFFICE = '1';
const RECEPTION = '10';

const Street = Schema.Struct({ id: Schema.String, name: Schema.String });
const Bench = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	streetId: Schema.String.pipe(Admin.refersTo(() => Street))
});

class Streets extends Admin.Resource('Streets', {
	schema: Street,
	title: 'name',
	right: MayChangeRooms,
	reads: readsWith(MayChangeRooms)
}) {}
class Benches extends Admin.Resource('Benches', {
	schema: Bench,
	title: 'name',
	right: MayOpenRooms,
	reads: readsWith(MayOpenRooms),
	inMenu: false
}) {}
class HouseRules extends Admin.Page('HouseRules', { group: 'House' }) {}
class Keys extends Admin.Page('Keys', { title: 'Keys and locks', right: MayChangeRooms }) {}

class TownAdmin extends Admin.Panel('TownAdmin', {
	serves: { commands: [] },
	resources: [Streets, Benches],
	pages: [HouseRules, Keys]
}) {}

const pure = { model: Schema.Null, message: Schema.Never } as const;

const Rules = Html.component({ name: 'Rules', ...pure }).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) => h.p.children('Quiet from ten.')
});

const KeyList = Html.component({
	name: 'KeyList',
	...pure,
	props: Schema.Struct({ person: Schema.String }),
	queries: {
		bench: { query: queriesOf(Benches).ReadRecord, args: () => ({ id: 'oak' }) }
	}
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) => {
		const bench = Option.getOrNull(AsyncResult.value(h.queries.bench))?.record;
		return h.p.children(`${personWith(h.props.person).name} has the key of ${bench?.name}`);
	}
});

const viewsWith = (views: ViewsOf<typeof TownAdmin>) =>
	pagesOf(TownAdmin, {
		title: 'Town',
		fieldTypes,
		sources: Layer.mergeAll(
			Layer.succeed(
				queriesOf(Streets).Source,
				sourceOf('Streets', [{ id: 'long', name: 'Long Street' }], [])
			),
			Layer.succeed(
				queriesOf(Benches).Source,
				sourceOf('Benches', [{ id: 'oak', name: 'Oak bench', streetId: 'long' }], [])
			)
		),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: '' }),
		views
	});

const both = { HouseRules: { page: Rules }, Keys: { page: KeyList } };

const opens = Effect.fn(function* (url: string, person = OFFICE, views = viewsWith(both)) {
	const session = yield* visit('', { url, person, views });
	yield* session.answered;
	return session;
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof opens>>;

const heading = HtmlLocator.role('heading', { level: 1 });
const menu = HtmlLocator.role('navigation', { name: 'Menu' });
const inMenu = (session: Session) =>
	session.root.all(Locator.inside(menu, HtmlLocator.role('link'))).map(Locator.textOf);
const path = HtmlLocator.role('navigation', { name: 'Breadcrumb' });
const current = Locator.inside(menu, Locator.attr('aria-current', 'page'));
const whole = (session: Session) => session.root.all(Locator.tag('main')).map(Locator.textOf);
const pageOf = (session: Session) =>
	session.root.all(Locator.attr('data-slot', 'content')).map(Locator.textOf);

test('a page of the project stands in the menu under its group and opens by its address', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens('/streets');
			expect(inMenu(session)).toEqual(['Streets', 'Keys and locks', 'House rules']);
			yield* session
				.expect(HtmlLocator.role('link', { name: 'House rules' }))
				.toHaveAttribute('href', '/house-rules');
			yield* session.follow('/house-rules');
			yield* session.answered;
			yield* session.expect(heading).toHaveText('House rules');
			yield* session.expect(Locator.text('Quiet from ten.')).toExist();
			yield* session.expect(current).toHaveText('House rules');
			yield* session.expect(path).toHaveText('AdminHouse rules');
			expect(session.root.head().title).toBe('House rules - Town');

			const again = yield* opens('/house-rules');
			expect(pageOf(again)).toEqual(['House rulesQuiet from ten.']);
		})
	));

test('a page of the project gets the person and reads the records of the panel', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens('/keys');
			const { name } = personWith(OFFICE);
			expect(pageOf(session)).toEqual([`Keys and locks${name} has the key of Oak bench`]);
		})
	));

test('a page without the right is out of the menu and answers like an unknown address', () =>
	run(
		Effect.gen(function* () {
			const closed = yield* opens('/keys', RECEPTION);
			expect(inMenu(closed)).toEqual(['House rules']);
			expect(closed.history.current().url).toBe('/keys');
			const unknown = yield* opens('/no-such-page', RECEPTION);
			expect(pageOf(closed)).toEqual(['This page does not exist.']);
			expect(whole(closed)).toEqual(whole(unknown));
		})
	));

test('a resource outside the menu opens by its address and is no first page', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens('/benches', RECEPTION);
			yield* session.expect(heading).toHaveText('Benches');
			expect(session.rows()).toHaveLength(1);
			yield* session.follow('/benches/oak');
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Oak bench');
			yield* session.follow('/');
			yield* session.answered;
			expect(session.history.current().url).toBe('/house-rules');
		})
	));

test('the code of a page loads when a person points at it, and a failure says so under its title', () =>
	run(
		Effect.gen(function* () {
			let loads = 0;
			const late = Component.lazy('Late', () => {
				loads += 1;
				return Promise.resolve(Rules);
			});
			const lost = Component.lazy('Lost', (): Promise<typeof KeyList> => {
				return Promise.reject(new Error('The file is gone'));
			});
			const session = yield* opens(
				'/streets',
				OFFICE,
				viewsWith({ HouseRules: { page: late }, Keys: { page: lost } })
			);
			expect(loads).toBe(0);
			yield* session.point('/house-rules');
			expect(loads).toBe(1);
			yield* session.follow('/house-rules');
			yield* session.answered;
			yield* session.expect(Locator.text('Quiet from ten.')).toExist();
			yield* session.follow('/keys');
			yield* session.answered;
			expect(pageOf(session)).toEqual(['Keys and locksThis page did not arrive. Load it again']);
		})
	));

test('a page that a person points at is answered once its code is there', () =>
	run(
		Effect.gen(function* () {
			const code = { isThere: false };
			const late = Component.lazy('Late', async () => {
				await pause(300);
				code.isThere = true;
				return Rules;
			});
			const session = yield* opens(
				'/streets',
				OFFICE,
				viewsWith({ HouseRules: { page: late }, Keys: { page: KeyList } })
			);
			yield* session.point('/house-rules');
			expect(code.isThere).toBe(false);
			yield* session.answered;
			expect(code.isThere).toBe(true);
		})
	));

test('a page without a component, and one with the address of a resource, are refused', () => {
	const lost = { HouseRules: { page: Rules } } as unknown as typeof both;
	expect(() => viewsWith(lost)).toThrow('The page Keys has no component in views of pagesOf');
	class Twin extends Admin.Panel('Twin', {
		serves: { commands: [] },
		resources: [Streets],
		pages: [Admin.Page('Streets')]
	}) {}
	expect(() =>
		pagesOf(Twin, {
			title: 'Twin',
			fieldTypes,
			sources: Layer.succeed(queriesOf(Streets).Source, sourceOf('Streets', [], [])),
			person: CurrentPerson,
			holds,
			account: ({ name }) => ({ name, detail: '' }),
			views: { Streets: { page: Rules } }
		})
	).toThrow('The resource Streets and the page Streets have the address /streets. Rename one.');
});

test('a page of the project closes with the role that opened it, and comes back with it', () =>
	run(
		Effect.gen(function* () {
			const signedIn = new Map<string, string>();
			const session = yield* visit('', {
				url: '/keys',
				person: OFFICE,
				signedIn,
				views: viewsWith(both)
			});
			yield* session.answered;
			const before = signedIn.get('session') ?? '';
			const give = Effect.fn(function* (stored: string) {
				signedIn.set('session', stored);
				yield* session.setVisible(false);
				yield* session.setVisible(true);
				yield* session.answered;
			});
			yield* session.expect(heading).toHaveText('Keys and locks');
			yield* give(before.replace('"role":"office"', '"role":"reception"'));
			expect(pageOf(session)).toEqual([expect.stringContaining('This page does not exist.')]);
			expect(inMenu(session)).toEqual(['House rules']);
			yield* give(before);
			yield* session.expect(heading).toHaveText('Keys and locks');
		})
	));
