import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import { FileWriter } from './files/writer.ts';
import type { RunRows } from './run-rows.ts';

export const removeErased = (rows: RunRows) =>
	Effect.map(Effect.serviceOption(FileWriter), (storage) =>
		Effect.fnUntraced(function* (resource: string) {
			const left = yield* rows.erasedFiles(resource);
			if (left.length === 0) return;
			if (Option.isNone(storage)) {
				if (left.some(({ forgotten }) => !forgotten))
					return yield* Effect.die(
						'Files of works still hold a record that was deleted for good, and nobody provides their storage'
					);
				return yield* Effect.logWarning(
					`Files of old works stay and may hold a record that was deleted for good, because nobody provides their storage: ${left.map(({ file }) => file).join(', ')}`
				);
			}
			const removed = yield* Effect.forEach(left, ({ run, file }) =>
				storage.value
					.remove(file)
					.pipe(Effect.andThen(rows.fileGone(run, file)), Effect.orDie, Effect.exit)
			);
			yield* Exit.asVoidAll(removed);
		})
	);
