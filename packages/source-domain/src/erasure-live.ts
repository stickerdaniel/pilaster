import * as Domain from '@alchemy.run/domain';
import type { Receipt } from '@alchemy.run/domain/Rewrite';
import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import { deletionIn } from './deleted.ts';
import { deletedIn, type Erasure } from './deletion.ts';
import { AFTER_THE_VALUES_ARE_GONE, BEFORE_THE_VALUES_GO } from './erasure-steps.ts';
import { NO_UPLOAD_AFTER } from './files/times.ts';
import type { Actor } from './flat.ts';
import { importOnce, type Imports } from './importing.ts';
import { unlinkingOf } from './link-erasure.ts';
import { decisionOn, type Listed } from './origin.ts';
import type { Log as LogOf } from './reader.ts';
import type { Runs } from './run.ts';
import { secretKeysOf } from './secret-service.ts';
import { openDeletions, type RecordStore } from './store.ts';

interface Records extends Imports {
	readonly schedule: (
		command: object,
		options: { readonly after: number; readonly commandId: string }
	) => Effect.Effect<unknown>;
	readonly rewrite: (
		id: string,
		rewrite: unknown,
		options: { readonly rewriteId: string }
	) => Effect.Effect<Receipt, unknown>;
	readonly rewritten: (
		receipt: Receipt,
		options: { readonly timeout: '10 minutes' }
	) => Effect.Effect<void, unknown>;
}

interface Sender {
	readonly send: (
		command: object,
		options: { readonly commandId: string }
	) => Effect.Effect<unknown, unknown>;
}

interface Heard {
	readonly event: { readonly _tag: string; readonly id: string; readonly by?: Actor };
	readonly envelope: Domain.Aggregate.Envelope;
}

type Declared = {
	readonly toLayer: (build: unknown) => Layer.Layer<never, never, RecordStore>;
};

class RunnerHost extends Context.Service<RunnerHost, unknown>()('Cluster.RunnerHost') {}

const ONCE = { rewriteId: 'deleted' };
const PATIENTLY = { timeout: '10 minutes' } as const;
const HOUR = 3_600_000;
const LOOK_AGAIN = Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('1 minute')]);

export const erasureLive = (
	listed: Listed,
	{ Erase, Policy, Deletions }: Erasure,
	PilasterRun: Runs['PilasterRun'],
	Log: LogOf<string>
) => {
	const { resourceName, origin } = listed;
	const { attaching, deletion, aggregate } = origin;
	if (!deletion) return Layer.empty;
	const { Delete, Erased } = deletion;
	const { aggregateName } = aggregate;
	const recordsOf = aggregate as unknown as Context.Key<never, Records>;
	const stepsOf = (steps: typeof BEFORE_THE_VALUES_GO) =>
		Effect.map(
			Effect.forEach(steps, (step) => step(listed, PilasterRun)),
			(made) => (id: string) => Effect.forEach(made, (step) => step(id), { discard: true })
		);

	const erase = Effect.gen(function* () {
		const records = yield* recordsOf;
		const rows = yield* openDeletions;
		const log = yield* Log;
		const unlink = yield* unlinkingOf(listed);
		const before = yield* stepsOf(BEFORE_THE_VALUES_GO);
		const after = yield* stepsOf(AFTER_THE_VALUES_ARE_GONE);
		const deleterOf = (id: string, by: string) =>
			Effect.map(
				log.list(id),
				({ entries }) => deletionIn(entries, deletion)?.by ?? { id: by, name: '' }
			);
		return ({ event: { id, by }, envelope }: Heard) =>
			Effect.gen(function* () {
				const deleted = deletedIn(yield* records.get(id));
				if (deleted?.deletion !== 'running') return;
				const at = DateTime.toEpochMillis(envelope.at);
				yield* rows.begin(aggregateName, { id, by: deleted.by, at });
				const emptiedAt = yield* Clock.currentTimeMillis;
				const unlinked = unlink(id, by ?? (yield* deleterOf(id, deleted.by)));
				yield* unlinked;
				yield* before(id);
				yield* records.rewritten(yield* records.rewrite(id, new Erase(), ONCE), PATIENTLY);
				yield* rows.forget(aggregateName, [id]);
				yield* unlinked;
				yield* after(id);
				const safeAt = (deleted.lastUploadAt ?? 0) + NO_UPLOAD_AFTER;
				if (attaching && emptiedAt < safeAt)
					return yield* records.schedule(new attaching.Sweep({ id }), {
						after: Math.max(0, safeAt - (yield* Clock.currentTimeMillis)) + 1000,
						commandId: `last upload ${envelope.seq}`
					});
				yield* importOnce(records, id, () => new Erased({ id }), 'erased');
			}).pipe(
				Effect.tapCause((cause) =>
					Cause.hasInterruptsOnly(cause)
						? Effect.void
						: Effect.logWarning(`${aggregateName} ${id} was deleted and still holds values`, cause)
				),
				Effect.orDie
			);
	});

	const enter = Effect.map(
		openDeletions,
		(rows) => (batch: readonly Heard[]) =>
			Effect.forEach(
				batch,
				({ event: { id, by }, envelope }) =>
					by
						? rows.begin(aggregateName, { id, by: by.id, at: DateTime.toEpochMillis(envelope.at) })
						: rows.finish(aggregateName, id),
				{ discard: true }
			)
	);

	const look = Effect.gen(function* () {
		const isRunner = Option.isSome(yield* Effect.serviceOption(RunnerHost));
		if (isRunner) return;
		const records = yield* recordsOf;
		const sending = yield* decisionOn(aggregate, Delete) as unknown as Context.Key<never, Sender>;
		const rows = yield* openDeletions;
		const keys = yield* secretKeysOf(origin.sighted.schema);
		const removeKeys = keys
			? Effect.gen(function* () {
					const vault = yield* Domain.Vault as unknown as Effect.Effect<Domain.Vault['Service']>;
					const entered = yield* rows.among(aggregateName);
					const subjectOf = (id: string) => `${aggregateName}/${id}`;
					const left = new Set(yield* keys.among(entered.map(({ id }) => subjectOf(id))));
					yield* Effect.forEach(
						entered.filter(({ id }) => left.has(subjectOf(id))),
						({ id }) =>
							Effect.gen(function* () {
								if (deletedIn(yield* records.get(id))) yield* vault.shred(subjectOf(id));
							}),
						{ concurrency: 4, discard: true }
					);
				}).pipe(
					Effect.catchCause((cause) =>
						Effect.logWarning(
							`The keys of deleted records of ${resourceName} may still be there`,
							cause
						)
					)
				)
			: Effect.void;
		const lookAt = (before?: number) =>
			Effect.gen(function* () {
				const due = yield* rows.due(aggregateName, before);
				if (due.length > 0)
					yield* Effect.logInfo(
						`${due.length} deleted ${due.length === 1 ? 'record' : 'records'} of ${resourceName} may still hold values. Their removal goes on`
					);
				yield* Effect.forEach(
					due,
					(id) =>
						Effect.gen(function* () {
							const deleted = deletedIn(yield* records.get(id));
							if (deleted?.deletion === 'finished') yield* rows.finish(aggregateName, id);
							if (deleted?.deletion === 'running')
								yield* sending.send(new Delete({ id }), {
									commandId: `due ${crypto.randomUUID()}`
								});
						}),
					{ concurrency: 4, discard: true }
				);
			}).pipe(
				Effect.sandbox,
				Effect.tapError((cause) =>
					Effect.logWarning(`Nobody could look for deleted records of ${resourceName}`, cause)
				),
				Effect.retry(LOOK_AGAIN),
				Effect.orDie,
				Effect.andThen(removeKeys)
			);
		const hourly = Effect.gen(function* () {
			yield* Effect.sleep(HOUR);
			yield* lookAt((yield* Clock.currentTimeMillis) - HOUR);
		});
		yield* Effect.sleep('1 second').pipe(
			Effect.andThen(lookAt()),
			Effect.andThen(Effect.forever(hourly)),
			Effect.forkScoped
		);
	});

	return Layer.mergeAll(
		(Policy as unknown as Declared).toLayer(erase),
		(Deletions as unknown as Declared).toLayer(enter),
		Layer.effectDiscard(look)
	);
};
