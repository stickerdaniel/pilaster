import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as Result from 'effect/Result';
import type * as Scope from 'effect/Scope';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { countedBy, isRecent, Period } from '#repo/core/internal';
import { RecordStore } from '#repo/source-domain';
import { startPostgres } from '#repo/source-domain/testing/postgres';
import { actAs } from './acting.ts';
import { Bookings } from './bookings/Bookings.ts';
import { bookings, BookingSource } from './bookings/reads.ts';
import { DemoApi } from './demo.ts';
import { generateFixtures } from './fixtures.ts';
import { Declined, Held, HeldPerDay, Overview, PerRoom, ToConfirm } from './overview.ts';
import { bookingsAround, NOON } from './testing/overview.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(NOON, 1000));
const { red, blue, BOOKINGS } = bookingsAround(set);
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOON);
});
afterEach(() => void vi.useRealTimers());

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const sourceFor = Effect.fn(function* (url: string, person: string) {
	const context = yield* Layer.build(
		BookingSource.pipe(
			Layer.provide(DemoApi.layerClientHttp(url)),
			Layer.provide([FetchHttpClient.layer, actAs(person)])
		)
	);
	const { total, tally } = yield* Effect.provide(bookings.Source, context);
	return { total, tally: tally as NonNullable<typeof tally> };
});

test('each number of the overview is the count of the list it leads to, in every period', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(set);
			const source = yield* sourceFor(url, '1');
			for (const period of Period.literals)
				for (const metric of Overview.metrics.filter(({ of }) => of === Bookings)) {
					const { by, trend, ...filtered } = countedBy(metric, period);
					const { count, parts, figure } = yield* source.tally({
						...filtered,
						by,
						...(trend && { trend })
					});
					if (isRecent(period)) expect(count).toBeGreaterThan(0);
					expect([metric.title, period, count]).toEqual([
						metric.title,
						period,
						yield* source.total(filtered)
					]);
					if (trend)
						expect(figure?.steps.reduce((sum, { amount }) => sum + (amount ?? 0), 0)).toBe(count);
					for (const { value, count } of parts.slice(0, 3)) {
						const filters = { ...filtered.filters, [by ?? '']: [String(value)] };
						expect(yield* source.total({ ...filtered, filters })).toBe(count);
					}
				}
		})
	));

test('a number counts the days up to now, and the same number of days before them', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: BOOKINGS });
			const { tally } = yield* sourceFor(url, '1');
			const month = 'last 30 days';
			expect(yield* tally(countedBy(Held, month))).toEqual({ count: 3, before: 2, parts: [] });
			expect(yield* tally(countedBy(Held, 'last 7 days'))).toMatchObject({ count: 2, before: 0 });
			expect(yield* tally(countedBy(Declined, month))).toMatchObject({ count: 1, before: 0 });
			expect(yield* tally(countedBy(ToConfirm, month))).toEqual({
				count: 1,
				before: null,
				parts: []
			});
			expect(yield* tally(countedBy(PerRoom, month))).toMatchObject({
				count: 3,
				parts: [
					{ ...blue, count: 2 },
					{ ...red, count: 1 }
				]
			});
		})
	));

test('a member counts only their own bookings, now and before', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: BOOKINGS });
			const month = 'last 30 days';
			const { tally } = yield* sourceFor(url, '9');
			expect(yield* tally(countedBy(Held, month))).toMatchObject({ count: 1, before: 0 });
			expect(yield* tally(countedBy(PerRoom, month))).toMatchObject({
				count: 1,
				parts: [{ ...red, count: 1 }]
			});
			expect(yield* tally(countedBy(ToConfirm, month))).toMatchObject({ count: 0 });
		})
	));

test('Postgres gives the same numbers as memory, to each person over the records they may see', () =>
	run(
		Effect.gen(function* () {
			const { store } = yield* Effect.flatMap(startPostgres, (server) => server.emptyDatabase);
			const numbersFrom = Effect.fn(function* (from: Layer.Layer<RecordStore>) {
				const { url, clientOf } = yield* startDemo({ ...set, bookings: BOOKINGS }, from);
				const numbersOf = Effect.fn(function* (person: string) {
					const { tally } = yield* sourceFor(url, person);
					const { RepairTally } = yield* clientOf(person);
					return {
						bookings: yield* Effect.forEach(Period.literals, (period) =>
							Effect.forEach([ToConfirm, Held, Declined, HeldPerDay, PerRoom], (metric) =>
								tally(countedBy(metric, period))
							)
						),
						repairs: yield* Effect.result(RepairTally({ search: '', filters: {}, by: 'roomId' }))
					};
				});
				return {
					office: yield* numbersOf('1'),
					reception: yield* numbersOf('10'),
					member: yield* numbersOf('9')
				};
			});
			const memory = yield* numbersFrom(RecordStore.layerMemory);
			expect(yield* numbersFrom(store)).toEqual(memory);
			const { office, reception, member } = memory;
			const repairsOf = ({ repairs }: typeof office) =>
				Result.match(repairs, { onSuccess: ({ count }) => count, onFailure: ({ _tag }) => _tag });
			const kept = set.repairs.filter(({ archived }) => !archived);
			expect([office, reception, member].map(repairsOf)).toEqual([
				kept.length,
				kept.filter(({ internal }) => !internal).length,
				'NotAllowed'
			]);
			expect(office.bookings).not.toEqual(member.bookings);
		})
	));
