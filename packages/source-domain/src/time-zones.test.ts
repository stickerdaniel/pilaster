import * as Domain from '@alchemy.run/domain';
import { toToolkit } from '@alchemy.run/domain/Ai';
import * as InMemory from '@alchemy.run/domain/InMemory';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { WorkflowEngine } from 'effect/workflow';
import { expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { makeTime } from './testing/time.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const Return = Schema.Struct({
	id: Schema.String,
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } })
});
class ReturnRecord extends Records.Aggregate('Return', {
	schema: Return,
	right: MayBorrow
}) {}
class Returns extends Records.Resource('Returns', {
	from: ReturnRecord,
	right: MayBorrow,
	title: 'id',
	sorts: ['id'],
	filters: ['at'],
	onMany: ['Archive'],
	exports: MayBorrow
}) {}

const resources = Records.all(Returns);
class Library extends Domain.Model('Library', resources) {}
class LibraryApi extends Domain.Api('LibraryApi', { model: Library }) {}

const NOW = Date.parse('2027-01-04T12:00:00Z');
const RETURNS = {
	'sunday in both': '2027-01-03T09:00:00Z',
	'monday in both': '2027-01-04T09:30:00Z',
	'tuesday in Kiritimati': '2027-01-04T11:00:00Z'
};

const opened = Effect.gen(function* () {
	const time = yield* makeTime;
	yield* time.jump(NOW - time.now());
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Library.layer(resources.layer)),
			Layer.provide(WorkflowEngine.layerMemory),
			Layer.provide(InMemory.make({ now: time.now }).layer),
			Layer.provideMerge(RecordStore.layerMemory),
			Layer.provideMerge(guardsLive),
			Layer.provideMerge(Layer.succeed(Clock.Clock, time.clock))
		)
	);
	const client = yield* LibraryApi.clientInProcess.pipe(
		Effect.provide(carry('ada')),
		Effect.provide(context)
	);
	const sent = yield* Effect.forEach(Object.entries(RETURNS), ([id, at]) =>
		client.CreateReturn({ id, at: Date.parse(at) })
	);
	const atLeast = sent.flatMap(({ commits }) => commits);
	yield* client.ReturnCount({ search: '', filters: {} }, { atLeast });
	const { toolkit, layer } = toToolkit(LibraryApi, {
		expose: ['ReturnPage', 'ArchiveReturnOnMany'],
		headers: Effect.succeed({ person: 'ada' })
	});
	const asksWith = (name: string, input: object) =>
		Effect.gen(function* () {
			const { handle } = yield* toolkit;
			const answers = yield* handle(name as never, { input } as never);
			const [last] = yield* Stream.runCollect(answers);
			return last;
		}).pipe(Effect.provide(layer), Effect.provide(context));
	return { client, asksWith, time };
});

const during = (word: 'today' | 'yesterday' | 'this week', zone: string) =>
	({ search: '', filters: { at: [{ during: word, zone }] } }) as const;
const page = { sort: { by: 'id', descending: false }, after: null } as const;

test.each([
	{
		zone: 'Europe/Berlin',
		today: ['monday in both', 'tuesday in Kiritimati'],
		before: 1,
		week: [2]
	},
	{
		zone: 'Pacific/Kiritimati',
		today: ['tuesday in Kiritimati'],
		before: 0,
		week: [1, 1]
	}
])(
	'at one moment a person in $zone reads the numbers of their own day at each place',
	({ zone, today, before, week }) =>
		run(
			Effect.gen(function* () {
				const { client } = yield* opened;
				const asked = during('today', zone);
				const { entries } = yield* client.ReturnPage({ ...asked, ...page, take: 25 });
				expect(entries.map(({ record }) => record.id)).toEqual(today);
				expect(yield* client.ReturnCount(asked)).toBe(today.length);
				expect(yield* client.ReturnTally({ ...asked, by: null })).toEqual({
					count: today.length,
					before,
					parts: []
				});
				const { figure } = yield* client.ReturnTally({
					...during('this week', zone),
					by: null,
					trend: { by: 'at', zone }
				});
				expect(figure?.steps.map(({ amount }) => amount)).toEqual(week);
				const { rows } = yield* client.ReturnExport({ ...asked, ...page, fields: ['id'] });
				expect(rows.map(({ record }) => record['id'])).toEqual(today);
			})
		)
);

test.each([
	['Europe/Berlin', ['sunday in both']],
	['Pacific/Kiritimati', ['monday in both', 'sunday in both']]
])('a run started in %s keeps the day of that zone', (zone, left) =>
	run(
		Effect.gen(function* () {
			const { client } = yield* opened;
			const { commits: atLeast } = yield* client.ArchiveReturnOnMany({
				id: 'today',
				chosen: during('today', zone)
			});
			yield* client.PilasterRunAnswer({ id: 'today' }, { atLeast }).pipe(
				Effect.repeat({
					until: ({ stands }) => stands._tag === 'Ended',
					schedule: Schedule.spaced('20 millis')
				}),
				Effect.timeout('30 seconds')
			);
			const everything = { search: '', filters: {}, ...page, take: 25 } as const;
			const { entries } = yield* client.ReturnPage(everything);
			expect(entries.map(({ record }) => record.id)).toEqual(left);
		})
	)
);

test('the server refuses a zone that it does not know, and nothing is read or archived', () =>
	run(
		Effect.gen(function* () {
			const { client, asksWith } = yield* opened;
			const asked = during('today', 'Mars/Base');
			for (const [name, input] of [
				['LibraryApi_ReturnPage_ask', { ...asked, ...page, take: 25 }],
				['LibraryApi_ArchiveReturnOnMany_send', { id: 'never', chosen: asked }]
			] as const) {
				const refused = JSON.stringify(yield* asksWith(name, input));
				expect(refused).toContain('The server does not know the time zone Mars/Base.');
			}
			expect(yield* client.ReturnCount({ search: '', filters: {} })).toBe(3);
		})
	));
