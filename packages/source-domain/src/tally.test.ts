import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { eachOf, tallyOf } from './tally.ts';

const Visit = Schema.Struct({ id: Schema.String, guest: Schema.String });

test('a tally names the 100 largest parts and still counts every record', () =>
	Effect.gen(function* () {
		const { table } = yield* RecordStore;
		const visits = yield* table({
			name: 'Visits',
			schema: Visit,
			search: [],
			filters: [],
			sorts: []
		});
		const guests = [...Array.from({ length: 120 }, (_, index) => `guest ${index}`), 'guest 119'];
		yield* visits.write(
			guests.map((guest, index) => {
				const id = `${index}`;
				return { id, row: { id, guest }, stream: id, seq: 1 };
			})
		);
		const selection = { where: {} };
		const { count, parts } = yield* tallyOf(visits, { selection, before: null, by: 'guest' });
		expect(count).toBe(121);
		expect(parts).toHaveLength(100);
		expect(parts[0]).toEqual({ value: 'guest 119', count: 2 });
	}).pipe(Effect.provide(RecordStore.layerMemory), Effect.runPromise));

test('a query of your own counts the rows that it was asked for, and no other', () =>
	Effect.gen(function* () {
		const { table } = yield* RecordStore;
		const visits = yield* table({
			name: 'Visits',
			schema: Visit,
			search: [],
			filters: [],
			sorts: []
		});
		yield* visits.write(
			['ada', 'ada', 'bo', 'cy'].map((guest, index) => {
				const id = `${index}`;
				return { id, row: { id, guest }, stream: id, seq: 1 };
			})
		);
		const each = { through: 'guest', ids: ['ada', 'dee'] };
		expect(yield* eachOf(visits, { selection: { where: {} }, each, now: 0 })).toMatchObject({
			count: 2,
			each: [
				{ id: 'ada', now: 2 },
				{ id: 'dee', now: 0 }
			]
		});
	}).pipe(Effect.provide(RecordStore.layerMemory), Effect.runPromise));
