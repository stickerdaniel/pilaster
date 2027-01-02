import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import { RecordStore } from '../store.ts';

type Store = RecordStore['Service'];

export const storeWith =
	(change: (store: Store) => Partial<Store>) =>
	<E, R>(store: Layer.Layer<RecordStore, E, R>) =>
		Layer.effect(
			RecordStore,
			Effect.map(RecordStore, (kept) => RecordStore.of({ ...kept, ...change(kept) }))
		).pipe(Layer.provide(store));

export const rowsBehind = (rows: Latch.Latch) =>
	storeWith(({ table }) => ({
		table: (shape) =>
			Effect.map(table(shape), (opened) => ({
				...opened,
				write: (writes) => Effect.andThen(Latch.await(rows), opened.write(writes))
			}))
	}));
