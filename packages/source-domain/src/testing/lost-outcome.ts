import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { RecordStore } from '../store.ts';

export const losingTheFirstOutcome = () => {
	const sent: string[] = [];
	const meanwhile: Array<Effect.Effect<void>> = [];
	const layer = Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (store) => {
			const sending: typeof store.runs.sending = (run, id, waits) => {
				sent.push(id);
				return store.runs.sending(run, id, waits);
			};
			const settle: typeof store.runs.settle = (run, lines) =>
				sent.length === 1 && lines.some(({ outcome }) => outcome === 'done')
					? (meanwhile.pop() ?? Effect.void)
					: store.runs.settle(run, lines);
			const runs = new Proxy(store.runs, {
				get: (rows, method) => Reflect.get({ sending, settle }, method) ?? Reflect.get(rows, method)
			});
			return RecordStore.of({ ...store, runs });
		})
	);
	return { sent, meanwhile, layer };
};
