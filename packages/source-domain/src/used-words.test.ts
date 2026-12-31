import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { openInn } from './testing/inn.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

interface Guest {
	readonly city?: string | null;
	readonly street?: string;
	readonly allergy?: string;
	readonly host?: string;
	readonly secret?: boolean;
}

describe.each(['memory', 'Postgres'] as const)('from %s', (kind) => {
	const openWith = Effect.fn(function* (guests: readonly Guest[]) {
		const as = yield* openInn(yield* STORES[kind]);
		const [ada, gil, pia] = yield* Effect.all([as('ada'), as('gil'), as('pia')]);
		const saved = yield* Effect.forEach(guests, ({ city = null, ...guest }, index) =>
			ada.CreateGuest({ id: `g${index}`, name: `Guest ${index}`, city, ...guest })
		);
		const atLeast = saved.flatMap(({ commits }) => commits);
		yield* ada.GuestCount({ search: '', filters: {} }, { atLeast });
		return { ada, gil, pia };
	});
	type Client = Effect.Success<ReturnType<typeof openWith>>['ada'];

	const offered = (client: Client, search: string, field = 'city') =>
		Effect.map(client.GuestChoices({ field, search }), ({ entries }) =>
			entries.map(({ label }) => label)
		);

	const from = (...cities: readonly string[]) => cities.map((city) => ({ city }));

	test('a person who types is offered the texts in use, the most used first and eight at most', () =>
		run(
			Effect.gen(function* () {
				const many = Array.from({ length: 9 }, (_, index) => `Port ${index}`);
				const { ada } = yield* openWith([
					...from('Bern', 'Berlin', 'Berlin', 'Oberberg', 'Rome', ...many, 'Port 8'),
					{ city: null }
				]);
				expect(yield* offered(ada, 'ber')).toEqual(['Berlin', 'Bern', 'Oberberg']);
				expect(yield* offered(ada, 'berlin wall')).toEqual([]);
				expect(yield* offered(ada, 'port')).toEqual(['Port 8', ...many.slice(0, 7)]);
				expect(yield* offered(ada, '')).toEqual([]);
				expect(yield* offered(ada, '  ')).toEqual([]);
			})
		));

	test('the offers compare letters as the search of the list does', () =>
		run(
			Effect.gen(function* () {
				const cities = ['Köln', 'KÖLN', 'Koln', '100% Aa', '1000 Aa', 'a_b', 'aXb', 'x\0y'];
				const { ada } = yield* openWith(from(...cities));
				for (const [search, found] of [
					['kö', ['KÖLN', 'Köln']],
					[' KÖ ', ['KÖLN', 'Köln']],
					['ko', ['Koln']],
					['0%', ['100% Aa']],
					['a_', ['a_b']],
					['x\0', ['x\0y']]
				] as const) {
					expect(yield* offered(ada, search)).toEqual(found);
					expect(yield* ada.GuestCount({ search, filters: {} })).toBe(found.length);
				}
			})
		));

	test('a text that only a hidden or an archived guest has is offered to nobody without them', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* openWith([
					...from('Berlin', 'Bern', 'Bern', 'Bergen'),
					{ city: 'Berlin', secret: true },
					{ city: 'Berlin', secret: true },
					{ city: 'Berwick', secret: true }
				]);
				expect(yield* offered(ada, 'ber')).toEqual(['Berlin', 'Bern', 'Bergen', 'Berwick']);
				expect(yield* offered(gil, 'ber')).toEqual(['Bern', 'Bergen', 'Berlin']);
				const asked = (search: string) => gil.GuestChoices({ field: 'city', search });
				expect(yield* asked('berwick')).toEqual(yield* asked('nobody has it'));
				const { commits: atLeast } = yield* ada.ArchiveGuest({ id: 'g3' });
				yield* ada.GuestCount({ search: '', filters: {} }, { atLeast });
				expect(yield* offered(gil, 'berg')).toEqual([]);
			})
		));

	test('a person who may not see the field gets a refusal, whether or not somebody has the text', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, pia } = yield* openWith([{ allergy: 'Nuts', city: 'Berlin' }]);
				expect(yield* offered(ada, 'nut', 'allergy')).toEqual(['Nuts']);
				for (const client of [gil, pia])
					for (const search of ['nut', 'milk', ''])
						expect(
							yield* Effect.flip(client.GuestChoices({ field: 'allergy', search }))
						).toMatchObject({ _tag: 'FieldUnseen', field: 'allergy' });
				expect(yield* offered(pia, 'berl')).toEqual([]);
				for (const field of ['name', 'host', 'none'])
					expect(yield* Effect.flip(ada.GuestChoices({ field, search: 'a' }))).toMatchObject({
						_tag: 'FieldUnseen',
						field
					});
			})
		));

	test('a rule that hides the field for some guests leaves their texts and their number out', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* openWith([
					{ street: 'High Street', host: 'gil' },
					{ street: 'Hill Road', host: 'gil' },
					{ street: 'Hill Road', host: 'gil' },
					{ street: 'High Street' },
					{ street: 'High Street' },
					{ street: 'Hidden Lane' },
					{ street: 'Highway', host: 'gil', secret: true }
				]);
				expect(yield* offered(ada, 'hi', 'street')).toEqual([
					'High Street',
					'Hill Road',
					'Hidden Lane',
					'Highway'
				]);
				expect(yield* offered(gil, 'HI', 'street')).toEqual(['Hill Road', 'High Street']);
				const asked = (search: string) => gil.GuestChoices({ field: 'street', search });
				expect(yield* asked('hidden')).toEqual(yield* asked('nobody has it'));
				const { gil: later } = yield* openWith([
					{ street: 'Hidden Lane' },
					{ street: 'Hidden Lane', host: 'gil' }
				]);
				expect(yield* offered(later, 'hidden', 'street')).toEqual(['Hidden Lane']);
			})
		));

	test('a link offers the texts of the links whose two records this person sees', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* openWith([{}, { secret: true }]);
				const room = yield* ada.CreateRoom({ id: 'r', name: 'Room' });
				const saved = yield* Effect.forEach(
					[
						['g0', 'Sea view'],
						['g1', 'Seat by the door']
					] as const,
					([guestId, wish]) => ada.AddStay({ guestId: [guestId], roomId: ['r'], wish })
				);
				const atLeast = [room, ...saved].flatMap(({ commits }) => commits);
				const ask = { field: 'wish', search: 'sea' };
				const all = yield* ada.StayChoices(ask, { atLeast });
				expect(all.entries.map(({ label }) => label)).toEqual(['Sea view', 'Seat by the door']);
				const seen = yield* gil.StayChoices(ask);
				expect(seen.entries.map(({ label }) => label)).toEqual(['Sea view']);
			})
		));
});
