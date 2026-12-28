import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { pagesWith } from '../pages.ts';
import { Records } from '../records.ts';
import { visit } from '../testing/app.ts';
import { bookingsAround, NOON } from '../testing/overview.ts';
import { startDemo } from '../testing/server.ts';
import { RoomRecord } from '../room.ts';
import { Rooms } from './Rooms.ts';

const COLUMN = 'Bookings held, last 7 days';
const { set } = Effect.runSync(generateFixtures(NOON, 1000));
const { red, ending, bookingsOf } = bookingsAround(set);
const two = bookingsOf([ending(-1, { hours: -6 }), ending(0, { hours: -6 })]);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOON);
});
afterEach(() => void vi.useRealTimers());

test('a lens has the seven days of a metric in its rows, until a person hides them there', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				class Every extends Records.Lens('Every', {
					from: RoomRecord,
					where: () => ({}),
					list: ['name']
				}) {}
				Object.assign(Object.getPrototypeOf(Rooms), { lenses: [Every] });
				const { url } = yield* startDemo({ ...set, bookings: two });
				const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
				yield* store.set('1/columns.Rooms', '{"card Held":false}');
				const opens = Effect.fn(function* (path: string) {
					const session = yield* visit(url, { url: path, views: pagesWith({}), store });
					yield* session.answered;
					const headers = session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf);
					return { headers, row: session.rows().find((row) => row.startsWith(red.label ?? '')) };
				});
				const lens = yield* opens(`/every?search=${red.label}`);
				expect(lens.headers.slice(0, 3)).toEqual(['', 'Name', COLUMN]);
				expect(lens.row).toContain('2 bookings in 7 days');
				yield* store.set('1/columns.Every', '{"card Held":false}');
				expect((yield* opens('/every')).headers).not.toContain(COLUMN);
			})
		)
	));
