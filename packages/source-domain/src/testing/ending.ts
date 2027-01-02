import type { ObjectStorage } from 'alchemy/Workers/ObjectHost';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { RecordStore } from '../store.ts';
import type { Seams } from './one-process.ts';

type Step = (name: string) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
type Method = (...args: readonly unknown[]) => Effect.Effect<unknown>;

class InTransaction extends Context.Reference<boolean>('ending/InTransaction', {
	defaultValue: () => false
}) {}

const WRITES = ['begin', 'finish', 'forget', 'erase', 'erased', 'write', 'dropFor'];

export const endingBefore = (
	last = Number.POSITIVE_INFINITY,
	writes = WRITES,
	counts: (name: string) => boolean = () => true
) => {
	const names: string[] = [];
	const ended = Deferred.makeUnsafe<void>();
	let isCounting = false;
	let isOff = false;
	const step: Step = (name) => (effect) =>
		Effect.suspend(() => {
			if (isOff) return Effect.never;
			if (isCounting && counts(name) && names.push(name) >= last) {
				isOff = true;
				Deferred.doneUnsafe(ended, Effect.void);
				return Effect.never;
			}
			return effect;
		});
	const alive = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		Effect.flatMap(InTransaction, (isInside) => (isOff && !isInside ? Effect.never : effect));
	const storageOf: Seams['storageOf'] = (object, storage) => {
		const outside =
			(name: string) =>
			<A, E, R>(effect: Effect.Effect<A, E, R>) =>
				Effect.flatMap(InTransaction, (isInside) =>
					isInside ? effect : step(`${object} ${name}`)(effect)
				);
		return {
			get: (key: string) => alive(storage.get(key)),
			list: (options?: object) => alive(storage.list(options)),
			put: (...args: readonly unknown[]) => outside('put')((storage.put as Method)(...args)),
			delete: (key: never) => outside('delete')((storage.delete as Method)(key)),
			transaction: (effect: Effect.Effect<unknown, unknown, unknown>) =>
				outside('transaction')(
					storage.transaction(Effect.provideService(effect, InTransaction, true))
				)
		} as unknown as ObjectStorage;
	};
	const stepped = <Rows extends object>(name: string, rows: Rows): Rows =>
		new Proxy(rows, {
			get: (_, method: string) => {
				const call = rows[method as keyof Rows] as Method;
				const isWrite = writes.includes(method);
				return (...args: readonly unknown[]) =>
					isWrite
						? step(`${name} ${method}`)(Effect.suspend(() => call(...args)))
						: alive(Effect.suspend(() => call(...args)));
			}
		});
	const layerStore = Layer.effect(
		RecordStore,
		Effect.map(
			RecordStore,
			({ table, counts, runs, deletions, here, notices, secretKeys, eventsInMemory }) =>
				RecordStore.of({
					runs: stepped('runs', runs),
					deletions: stepped('deletions', deletions),
					here,
					secretKeys,
					counts,
					eventsInMemory,
					journalOf: () => Effect.undefined,
					notices: stepped('notices', notices),
					table: (shape) =>
						Effect.map(table(shape), (opened) => stepped(`table ${shape.name}`, opened))
				})
		)
	);
	return {
		names,
		ended: Deferred.await(ended),
		begin: Effect.sync(() => void (isCounting = true)),
		rest: Effect.sync(() => void (isCounting = false)),
		isOff: () => isOff,
		seams: { storageOf, isOff: () => isOff },
		layerStore
	};
};
export type Ending = ReturnType<typeof endingBefore>;
