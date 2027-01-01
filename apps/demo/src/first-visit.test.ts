import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type * as Ui from 'effect/ui';
import type * as UiHtml from 'effect/ui/html';
import { expect, test, vi } from 'vitest';
import type * as Admin from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { CurrentPerson } from './acting.ts';
import { DemoAdmin } from './admin.ts';
import { generateFixtures } from './fixtures.ts';
import { AppRoute } from './pages.ts';
import { Rooms } from './rooms/Rooms.ts';
import { startDemo } from './testing/server.ts';

const built: string[] = [];
const noted =
	<Args extends readonly unknown[], Made>(
		make: (...args: Args) => Made,
		nameOf: (...args: Args) => string
	) =>
	(...args: Args) => {
		built.push(nameOf(...args));
		return make(...args);
	};

const loadCounted = async () => {
	vi.resetModules();
	vi.doMock('effect/ui', async (load) => {
		const real = await load<typeof Ui>();
		const Service = () => noted(real.Query.Service() as never, (name: string) => `query ${name}`);
		const union = noted(
			real.Route.union,
			(routes) => `addresses ${Object.keys(routes).find((tag) => !tag.startsWith('/'))}`
		);
		return { ...real, Query: { ...real.Query, Service }, Route: { ...real.Route, union } };
	});
	vi.doMock('effect/ui/html', async (load) => {
		const real = await load<typeof UiHtml>();
		const component = noted(
			real.Html.component as never,
			({ name }: { name: string }) => `page ${name}`
		);
		return { ...real, Html: { ...real.Html, component } };
	});
	vi.doMock('#repo/core/internal', async (load) => {
		const real = await load<typeof Admin>();
		return {
			...real,
			fieldOf: noted(real.fieldOf, (id) => `field ${id}`),
			inputsOf: noted(real.inputsOf, ({ command }) => `inputs ${command.tag}`)
		};
	});
	return import('./testing/app.ts');
};

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));

const OF_ROOMS = / Rooms|field (capacity|rate|icom)$|inputs \w+Room$/;
const NOT_VISITED = / Parts|page Repairs|inputs \w+(Part|Repair)$/;

test('pages, queries, addresses and fields of a resource exist from its first visit, once', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
		const { visit } = yield* Effect.promise(loadCounted);
		const session = yield* visit(url);
		yield* session.answered;
		expect(built).toContain('query Bookings/ReadPage');
		expect(built.filter((name) => OF_ROOMS.test(name))).toEqual([]);

		yield* session.follow('/rooms');
		yield* session.answered;
		expect(session.rows()).toHaveLength(25);
		const ofRooms = built.filter((name) => OF_ROOMS.test(name));
		expect(ofRooms).toEqual(
			expect.arrayContaining([
				'page RoomsList',
				'page RoomsRecord',
				'field capacity',
				'inputs AddRoom'
			])
		);
		expect(ofRooms.filter((name) => /^(query|addresses)/.test(name)).toSorted()).toEqual([
			'addresses Rooms',
			'query Rooms/CountRecords',
			'query Rooms/FindLastPage',
			'query Rooms/ReadAvailable',
			'query Rooms/ReadEarlier',
			'query Rooms/ReadPage',
			'query Rooms/ReadRecord',
			'query Rooms/TallyRecords'
		]);

		yield* session.follow('/bookings');
		yield* session.answered;
		expect(built.filter((name) => NOT_VISITED.test(name))).toEqual([]);
		yield* session.follow(`/rooms/${set.rooms[0]?.id}`);
		yield* session.answered;
		expect(built.filter((name) => OF_ROOMS.test(name))).toEqual([
			...ofRooms,
			'page RoomsRecordNumbers'
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

const [room] = set.rooms;

test.each(['/desk', '#', ''])(
	'under the base "%s" an address means the same as in one union',
	(base) => {
		AppRoute.setBase(base);
		const whole = AppRoute.subset(Object.keys(AppRoute.routes) as []);
		const paths = [
			'/',
			'/sign-out',
			'/rooms',
			'/rooms/',
			'//rooms',
			'/rooms?sort=capacity.desc&page=2',
			'/rooms?page=none&page_size=7',
			`/rooms/${room?.id}`,
			`/rooms/${room?.id}/edit`,
			'/rooms/new',
			'/rooms/1/2/3',
			'/rooms/%E0%A4%A',
			'/rooms%2F1',
			'/repairs/new',
			'/elsewhere/rooms',
			'/elsewhere'
		];
		for (const path of paths) {
			const url = `${base}${path}`;
			const found = AppRoute.resolve(url);
			expect(found, url).toEqual(whole.resolve(url));
			const { route } = Option.getOrThrow(found);
			expect(AppRoute.print(route as never), url).toBe(whole.print(route as never));
			expect(AppRoute.printPath(route as never), url).toBe(whole.printPath(route as never));
		}
		expect(AppRoute.resolve('/away/rooms')).toEqual(whole.resolve('/away/rooms'));
		AppRoute.setBase('');
	}
);

const startWith = (changes: object) => () =>
	pagesOf(
		{
			...DemoAdmin,
			dashboards: [],
			pages: [],
			resources: [Object.assign(class extends Rooms {}, changes)]
		} as never,
		{
			title: 'Test',
			fieldTypes: fieldTypes as never,
			sources: Layer.empty as never,
			person: CurrentPerson,
			holds: () => () => true,
			account: () => ({ name: '', detail: '' })
		}
	);

test('a resource whose name the routes need stops the start', () => {
	expect(startWith({ resourceName: 'Halls' })).not.toThrow();
	expect(startWith({ resourceName: 'print' })).toThrow(/^The routes have a member print/);
	expect(startWith({ resourceName: 'then' })).toThrow(/^The routes have a member then/);
});

test('a filter that no address can hold stops the start', () => {
	const icom = Schema.instanceOf(Map).annotate({ admin: { kind: 'boolean' } });
	const schema = Schema.Struct({ ...Rooms.schema.fields, icom });
	expect(startWith({ schema, filters: [] })).not.toThrow();
	expect(startWith({ schema, filters: ['icom'] })).toThrow(/codec/);
});
