import type { Progress } from '@alchemy.run/domain/Projection';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import { isOnRunner } from './on-runner.ts';
import type { Listed } from './origin.ts';
import { openPlaces, storeOfGuards } from './reader.ts';
import type { AnyRecord } from './sight.ts';
import { hostOf } from './standing-of.ts';
import {
	PilasterTaken,
	PilasterValueTaken,
	placeOf,
	printsIn,
	uniqueFieldsOf,
	type Taken
} from './taken.ts';

interface Watch {
	readonly full: Latch.Latch;
	readonly patientUntil: number;
}

type Stored = AnyRecord & { readonly revision: number };

interface Marks {
	readonly get: (table: string) => Effect.Effect<Taken>;
	readonly import: (
		table: string,
		events: readonly object[],
		options: { readonly commandId: string; readonly expectedVersion: number }
	) => Effect.Effect<unknown, { readonly _tag: 'UnexpectedVersion' }>;
}

const PATIENCE = 5_000;
const SETTLES = 90_000;
const EACH_SECOND = Schedule.spaced('1 second');
const OFTEN = Schedule.min([Schedule.exponential('10 millis'), Schedule.spaced('250 millis')]);

const watches = new WeakMap<Progress, Watch>();

const progressOf = ({ rows }: Listed) => rows.Progress as Context.Key<never, Progress>;

const stuck = ({ shape, resourceName }: Listed) =>
	Effect.logWarning(
		`The table ${shape.name} stays without some records, because a release with a higher version started before it was full. Raise version of ${resourceName} above each number that it had. Until then nobody can save a new value in ${(shape.unique ?? []).join(' or ')}.`
	);

const claimFor = (marks: Marks, place: string, holder: Stored): Effect.Effect<void> =>
	Effect.gen(function* () {
		const { turn, by, ...before } = yield* marks.get(place);
		if (by.includes(holder.id)) return;
		const { revision, until } = by.length > 0 ? before : { revision: holder.revision, until: null };
		yield* marks.import(
			place,
			[new PilasterValueTaken({ by: [holder.id, ...by], revision, until })],
			{ commandId: `${place}/${turn}/${holder.id}`, expectedVersion: turn }
		);
	}).pipe(Effect.catchTag('UnexpectedVersion', () => claimFor(marks, place, holder)));

const claimedFor = Effect.fnUntraced(function* (
	{ origin: { aggregate, sighted, storedIn }, shape: { name, unique = [] }, resourceName }: Listed,
	marks: Marks,
	ids: readonly string[]
) {
	if (ids.length === 0) return;
	yield* Effect.logWarning(
		`The table ${name} stays without ${ids.length} of the records that another table of ${aggregate.aggregateName} has. Raise version of ${resourceName} above each number that it had, and the list shows them.`
	);
	const host = yield* hostOf(aggregate);
	const fields = uniqueFieldsOf(sighted.schema, unique);
	yield* Effect.forEach(
		ids,
		Effect.fnUntraced(function* (id) {
			const record = storedIn(yield* host.get(id)) as Stored | null;
			if (!record) return;
			for (const { unique, print } of printsIn(fields, record))
				yield* claimFor(marks, placeOf(aggregate.aggregateName, unique, print), record);
		}),
		{ concurrency: 8, discard: true }
	);
});

const filled = (listed: Listed): Effect.Effect<void> =>
	Effect.gen(function* () {
		const { name, of } = listed.shape;
		const { history } = yield* progressOf(listed);
		const { complete } = yield* history;
		const marks = (yield* hostOf(PilasterTaken)) as unknown as Marks;
		const began = yield* Clock.currentTimeMillis;
		const mark = (table: string, turn: number, by: readonly string[], until: number | null) =>
			marks.import(table, [new PilasterValueTaken({ by, revision: 0, until })], {
				commandId: `${table}/${turn}/${began}`,
				expectedVersion: turn
			});

		for (const table of listed.former) {
			const { turn, by, until } = yield* marks.get(table);
			if (until === null && by.length === 0) yield* mark(table, turn, [name], null);
		}
		const { turn, by, until } = yield* marks.get(name);
		if (until !== null) return;
		if (by.length > 0) return yield* Effect.andThen(stuck(listed), Effect.never);
		const rows = yield* openPlaces(listed);
		const { deletions } = yield* storeOfGuards;
		const lacking = (most?: number) =>
			of ? deletions.lackedBy(name, of.aggregate, most) : Effect.succeed([]);
		const count = yield* rows.count({ where: {} });
		const isLacking = (yield* lacking(1)).length > 0;
		const isNew = turn === 0 && count === 0 && !isLacking;
		if (turn === 0 && complete && !isLacking) return void (yield* mark(name, turn, [], began));
		if (turn === 0) yield* mark(name, turn, [], null);
		yield* Effect.repeat(history, { until: (reached) => reached.complete, schedule: OFTEN });
		const took = (yield* Clock.currentTimeMillis) - began;
		const isMarked = Effect.map(marks.get(name), ({ until }) => until !== null);
		yield* Effect.race(
			Effect.sleep(isNew ? Math.min(took, SETTLES) : SETTLES),
			Effect.repeat(isMarked, { until: (isDone) => isDone, schedule: EACH_SECOND })
		);
		if (yield* isMarked) return;
		yield* claimedFor(listed, marks, yield* lacking());
		yield* mark(name, 1, [], yield* Clock.currentTimeMillis);
	}).pipe(Effect.catchTag('UnexpectedVersion', () => filled(listed)));

const watchOver = Effect.fnUntraced(function* <R>(
	listed: Listed,
	fork: (work: Effect.Effect<void>) => Effect.Effect<unknown, never, R>
) {
	const full = Latch.makeUnsafe();
	const watch = { full, patientUntil: (yield* Clock.currentTimeMillis) + PATIENCE };
	watches.set(yield* progressOf(listed), watch);
	yield* fork(
		filled(listed).pipe(
			Effect.sandbox,
			Effect.tapError((cause) =>
				Effect.logWarning(`The server asks again whether ${listed.shape.name} is full`, cause)
			),
			Effect.retry(EACH_SECOND),
			Effect.orDie,
			Effect.andThen(Latch.open(full)),
			Effect.asVoid
		)
	);
	return watch;
});

export const tablesLive = (lists: readonly Listed[]) =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			if (yield* isOnRunner) return;
			yield* Effect.forEach(
				lists.filter(({ shape: { unique = [] } }) => unique.length > 0),
				(listed) => watchOver(listed, Effect.forkScoped),
				{ discard: true }
			);
		})
	);

export const isFull = Effect.fnUntraced(function* (listed: Listed) {
	const { full, patientUntil } =
		watches.get(yield* progressOf(listed)) ?? (yield* watchOver(listed, Effect.forkDetach));
	const left = patientUntil - (yield* Clock.currentTimeMillis);
	if (Latch.isOpen(full) || left <= 0) return Latch.isOpen(full);
	yield* Effect.timeoutOption(full.await, left);
	return Latch.isOpen(full);
});
