import type { Progress } from '@alchemy.run/domain/Projection';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import type { Listed } from './origin.ts';
import { hostOf } from './standing-of.ts';
import { PilasterTaken, PilasterValueTaken, type Taken } from './taken.ts';

interface Watch {
	readonly full: Latch.Latch;
	readonly patientUntil: number;
}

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
const OFTEN = Schedule.min([Schedule.exponential('10 millis'), Schedule.spaced('250 millis')]);

const watches = new WeakMap<Progress, Watch>();

const progressOf = ({ rows }: Listed) => rows.Progress as Context.Key<never, Progress>;

const filled = (listed: Listed): Effect.Effect<void> =>
	Effect.gen(function* () {
		const { name } = listed.shape;
		const { history } = yield* progressOf(listed);
		const marks = (yield* hostOf(PilasterTaken)) as unknown as Marks;
		const began = yield* Clock.currentTimeMillis;
		const mark = (table: string, turn: number, until: number | null) =>
			marks.import(table, [new PilasterValueTaken({ by: [], revision: 0, until })], {
				commandId: `${table}/${turn}/${began}`,
				expectedVersion: turn
			});

		for (const table of listed.former) {
			const { turn, until } = yield* marks.get(table);
			if (turn === 1 && until === null) yield* mark(table, turn, null);
		}
		const { complete } = yield* history;
		const { turn, until } = yield* marks.get(name);
		if (until !== null || (complete && turn === 0)) return;
		if (turn > 1) {
			yield* Effect.logWarning(
				`A release with a higher version started before the table ${name} was full, so it stays without some records. Raise version of ${listed.resourceName} above the number of that release. Until then nobody can save a new value in ${(listed.shape.unique ?? []).join(' or ')}.`
			);
			return yield* Effect.never;
		}
		if (turn === 0) yield* mark(name, 0, null);
		yield* Effect.repeat(history, { until: (reached) => reached.complete, schedule: OFTEN });
		const took = (yield* Clock.currentTimeMillis) - began;
		const isNew = turn === 0 && name === listed.resourceName;
		yield* Effect.race(
			Effect.sleep(isNew ? Math.min(took, SETTLES) : SETTLES),
			Effect.repeat(marks.get(name), {
				until: (marked) => marked.until !== null,
				schedule: Schedule.spaced('1 second')
			})
		);
		if ((yield* marks.get(name)).until === null)
			yield* mark(name, 1, yield* Clock.currentTimeMillis);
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
			Effect.retry(Schedule.spaced('1 second')),
			Effect.orDie,
			Effect.andThen(Latch.open(full)),
			Effect.asVoid
		)
	);
	return watch;
});

export const tablesLive = (lists: readonly Listed[]) =>
	Layer.effectDiscard(
		Effect.forEach(
			lists.filter(({ shape: { unique = [] } }) => unique.length > 0),
			(listed) => watchOver(listed, Effect.forkScoped),
			{ discard: true }
		)
	);

export const isFull = Effect.fnUntraced(function* (listed: Listed) {
	const { full, patientUntil } =
		watches.get(yield* progressOf(listed)) ?? (yield* watchOver(listed, Effect.forkDetach));
	const left = patientUntil - (yield* Clock.currentTimeMillis);
	if (Latch.isOpen(full) || left <= 0) return Latch.isOpen(full);
	yield* Effect.timeoutOption(full.await, left);
	return Latch.isOpen(full);
});
