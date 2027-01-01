import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { Country, Email, Money, Slug, Url } from '#repo/core';
import { startPostgres } from './testing/postgres.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const plain = {
	page: Schema.String,
	contact: Schema.String,
	slug: Schema.String,
	country: Schema.String,
	price: Schema.Number
};
const strict: typeof plain = {
	page: Url(),
	contact: Email(),
	slug: Slug({ from: 'name' }),
	country: Country(),
	price: Money('EUR')
};

const depotWith = (fields: typeof plain) => {
	const Part = Schema.Struct({ id: Schema.String, name: Schema.String, ...fields });
	class PartRecord extends Records.Aggregate('Part', {
		schema: Part,
		right: MayBorrow
	}) {}
	class Parts extends Records.Resource('Parts', {
		from: PartRecord,
		right: MayBorrow,
		title: 'name'
	}) {}
	const resources = Records.all(Parts);
	class Depot extends Domain.Model('Depot', resources) {}
	class DepotApi extends Domain.Api('DepotApi', { model: Depot }) {}
	return {
		DepotApi,
		live: resources.guards.pipe(
			Layer.provideMerge(Depot.layer(resources.layer)),
			Layer.provideMerge(guardsLive)
		)
	};
};

const former = {
	id: 'a',
	name: 'Hinge',
	page: 'javascript:alert(1)',
	contact: 'Ada, second floor',
	slug: 'The Hinge',
	country: 'Germany',
	price: 4.999
};
const listing = {
	search: '',
	filters: {},
	sort: { by: 'id', descending: false },
	take: 25,
	after: null
} as const;

test('a record from before a stricter kind is read and changed, and only new values are refused', () =>
	Effect.gen(function* () {
		const { store } = yield* Effect.flatMap(startPostgres, (server) => server.emptyDatabase);
		const stored = Layer.succeedContext(yield* Layer.build(store));
		const host = Layer.succeedContext(yield* Layer.build(Domain.InMemory));
		const open = Effect.fn(function* ({ DepotApi, live }: ReturnType<typeof depotWith>) {
			const context = yield* Layer.build(live.pipe(Layer.provide([host, stored])));
			return yield* DepotApi.clientInProcess.pipe(
				Effect.provide(carry('ada')),
				Effect.provideContext(context)
			);
		});
		yield* Effect.gen(function* () {
			const client = yield* open(depotWith(plain));
			yield* client.CreatePart(former);
			yield* client.PartPage(listing).pipe(
				Effect.repeat({
					until: ({ entries }) => entries.length === 1,
					schedule: Schedule.spaced('20 millis')
				})
			);
		}).pipe(Effect.scoped);

		const client = yield* open(depotWith(strict));
		const { entries } = yield* client.PartPage(listing);
		expect(entries.map(({ record }) => record)).toMatchObject([former]);
		const { commits: atLeast } = yield* client.UpdatePart({
			id: 'a',
			revision: 1,
			changes: { name: 'Big hinge' }
		});
		for (const field of ['page', 'contact', 'slug', 'country', 'price'] as const) {
			const changes = { [field]: former[field] };
			const refused = yield* Effect.exit(client.UpdatePart({ id: 'a', revision: 2, changes }));
			expect([field, refused._tag]).toEqual([field, 'Failure']);
		}
		const found = yield* client.PartDetails({ id: 'a' }, { atLeast });
		expect(found?.record).toMatchObject({ ...former, name: 'Big hinge', revision: 2 });
		expect(found?.history).toHaveLength(2);
	}).pipe(Effect.scoped, Effect.runPromise));
