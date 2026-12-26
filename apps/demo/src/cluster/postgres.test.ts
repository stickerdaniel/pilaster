import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { expect, test } from 'vitest';
import { RecordStore } from '#repo/source-domain';
import { startPostgres } from '#repo/source-domain/testing/postgres';
import { actAs } from '../acting.ts';
import { DemoApi, hostDemo, seed } from '../demo.ts';
import { generateFixtures } from '../fixtures.ts';

const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const some = { ...set, bookings: set.bookings.slice(0, 60), repairs: set.repairs.slice(0, 5) };
const OFFICE = '1';
const MEMBER = '3';
const everything = { search: '', status: null, sortBy: 'start', descending: false } as const;

const answersFrom = Effect.fn(function* (store: Layer.Layer<RecordStore>) {
	const services = yield* Layer.build(
		Layer.effectDiscard(seed(some)).pipe(Layer.provideMerge(hostDemo(Domain.InMemory, store)))
	);
	const readAs = Effect.fn(function* (person: string) {
		const client = yield* Effect.provide(
			DemoApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), actAs(person))
		);
		const page = { ...everything, take: 25 } as const;
		const first = yield* client.BookingPage({ ...page, after: null });
		return {
			first,
			second: yield* client.BookingPage({ ...page, after: first.next }),
			last: yield* client.BookingLastPage({ ...page, descending: true }),
			latest: yield* client.BookingPage({ ...page, sortBy: 'end', descending: true, after: null }),
			found: yield* client.BookingPage({ ...page, search: ' ASHDOWN', after: null }),
			confirmed: yield* client.BookingCount({ search: 'studio', status: 'confirmed' }),
			options: yield* client.BookingOptions({}),
			record: yield* client.BookingRecord({ bookingId: '3' })
		};
	});
	return { office: yield* readAs(OFFICE), member: yield* readAs(MEMBER) };
});

test('the bookings and their directory give the same answers from Postgres as from memory', async () => {
	const { memory, postgres } = await Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { store } = yield* Effect.flatMap(startPostgres, (server) => server.emptyDatabase);
				return {
					memory: yield* answersFrom(RecordStore.layerMemory),
					postgres: yield* answersFrom(store)
				};
			})
		)
	);
	expect(postgres).toEqual(memory);
	const { office, member } = postgres;
	expect(office.first.entries).toHaveLength(25);
	expect(office.found.entries).not.toEqual([]);
	expect(office.found.entries.every(({ person }) => person.includes('Ashdown'))).toBe(true);
	expect(office.confirmed).toBeGreaterThan(0);
	expect(office.options.persons).toHaveLength(set.persons.length);
	expect(office.record?.history.length).toBeGreaterThan(1);
	expect(member.options.persons.map(({ id }) => id)).toEqual([MEMBER]);
	expect(manifest.B3.bookingIds).toEqual(
		expect.arrayContaining(member.first.entries.map(({ id }) => id))
	);
}, 120_000);
