import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { layerPostgres } from './postgres.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeRunner } from './testing/runner.ts';
import { carry, guardsLive, MaySeeShelves, Records } from './testing/workshop.ts';

const Member = Schema.Struct({ id: Schema.String, name: Schema.String });

const clubAt = (version: number) => {
	class MemberRecord extends Records.Aggregate('Member', {
		schema: Member,
		right: MaySeeShelves
	}) {}
	class Members extends Records.Resource('Members', {
		from: MemberRecord,
		version,
		right: MaySeeShelves,
		title: 'name',
		sorts: ['name'],
		exports: MaySeeShelves
	}) {}
	const resources = Records.all(Members);
	class Club extends Domain.Model('Club', resources) {}
	class ClubApi extends Domain.Api('ClubApi', { model: Club }) {}
	const live = resources.guards.pipe(
		Layer.provideMerge(Club.layer(resources.layer)),
		Layer.provideMerge(guardsLive)
	);
	return { ClubApi, live };
};

const everyMember = {
	search: '',
	filters: {},
	sort: { by: 'name', descending: false },
	fields: ['name'],
	after: null
} as const;

test(
	'a release with a higher version takes over the records of the one before it on a cluster',
	() =>
		Effect.gen(function* () {
			const { url, client } = yield* (yield* startPostgres).emptyDatabase;
			const release = Effect.fn(function* (version: number) {
				const { host, join } = makeRunner(url);
				const { ClubApi, live } = clubAt(version);
				const server = yield* Layer.build(
					live.pipe(
						Layer.provide(host),
						Layer.provide(layerPostgres(client, { model: ClubApi.model }))
					)
				);
				const cluster = yield* join;
				const ada = yield* ClubApi.clientInProcess.pipe(
					Effect.provide(carry('ada')),
					Effect.provide(server)
				);
				const names = ada.MemberExport(everyMember).pipe(
					Effect.map(({ rows }) => rows.map(({ record }) => record['name'])),
					Effect.retry(Schedule.spaced('100 millis'))
				);
				return { ada, names: Effect.provideContext(names, cluster), cluster };
			});
			yield* Effect.scoped(
				Effect.gen(function* () {
					const { ada, names, cluster } = yield* release(0);
					yield* Effect.forEach(['Ann', 'Ben', 'Cem'], (name) =>
						ada.CreateMember({ id: name.toLowerCase(), name })
					).pipe(Effect.provideContext(cluster));
					yield* names;
				})
			);
			yield* Effect.scoped(
				Effect.gen(function* () {
					const { names } = yield* release(1);
					expect(yield* names).toEqual(['Ann', 'Ben', 'Cem']);
				})
			);
		}).pipe(Effect.scoped, Effect.runPromise),
	120_000
);
