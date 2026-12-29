import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import type { FileFailure } from '#repo/core/internal';
import { queriesOf } from '../resource/resource-queries.ts';
import { filesOf, type Whole } from './source-files.ts';

const AT_ONCE = 100;
const TOGETHER = '20 millis';

interface Wanted {
	readonly id: string;
	readonly key: string;
	readonly answer: Deferred.Deferred<string | null, FileFailure>;
}

export const smallCopiesOf = (kit: Whole) => {
	const { Holds } = queriesOf(kit.whole);
	const ask = filesOf(kit);
	const waiting = new Map<object, Wanted[]>();

	const send = Effect.fnUntraced(function* (source: object, wanted: Wanted[]) {
		yield* Effect.sleep(TOGETHER);
		if (waiting.get(source) === wanted) waiting.delete(source);
		const found = yield* Effect.exit(
			ask(
				({ pictures }) =>
					pictures?.(wanted.map(({ id, key }) => ({ id, key }))) ?? Effect.succeed([])
			)
		);
		for (const { key, answer } of wanted)
			yield* Deferred.done(
				answer,
				Exit.map(found, (all) => all.find((each) => each.key === key)?.address ?? null)
			);
	});

	return Effect.fnUntraced(function* (id: string, key: string) {
		const { source } = yield* Effect.flatten(Holds);
		const answer = yield* Deferred.make<string | null, FileFailure>();
		const together = waiting.get(source);
		if (together && together.length < AT_ONCE) together.push({ id, key, answer });
		else {
			const wanted = [{ id, key, answer }];
			waiting.set(source, wanted);
			yield* Effect.forkDetach(send(source, wanted));
		}
		return yield* Deferred.await(answer);
	});
};
