import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import type { FileFailure } from '#repo/core/internal';
import { queriesOf } from '../resource/resource-queries.ts';
import { filesOf, type Whole } from './source-files.ts';
import { tabIsShown } from './watch-return.ts';

const AT_ONCE = 100;
const TOGETHER = '20 millis';
const RETRY = '2 seconds';
export const KEPT_FOR = 14 * 60_000;

interface SmallCopy {
	readonly address: string | null;
	readonly at: number;
}
interface Wanted {
	readonly id: string;
	readonly key: string;
	readonly answer: Deferred.Deferred<SmallCopy, FileFailure>;
}

export const smallCopiesOf = (kit: Whole) => {
	const { Holds } = queriesOf(kit.whole);
	const ask = filesOf(kit);
	const waiting = new Map<object, Wanted[]>();
	const kept = new WeakMap<object, Map<string, SmallCopy>>();

	const send = Effect.fnUntraced(function* (source: object, wanted: Wanted[]) {
		yield* Effect.sleep(TOGETHER);
		if (waiting.get(source) === wanted) waiting.delete(source);
		const found = yield* Effect.exit(
			ask(
				({ pictures }) =>
					pictures?.(wanted.map(({ id, key }) => ({ id, key }))) ?? Effect.succeed([])
			)
		);
		const at = performance.now();
		const copies = kept.get(source) ?? new Map<string, SmallCopy>();
		kept.set(source, copies);
		if (Exit.isSuccess(found))
			for (const { key, address } of found.value) copies.set(key, { address, at });
		for (const { key, answer } of wanted)
			yield* Deferred.done(
				answer,
				Exit.map(found, (all) => ({
					address: all.find((each) => each.key === key)?.address ?? null,
					at
				}))
			);
	});

	const find = Effect.fnUntraced(function* (id: string, key: string, failed: string) {
		const { source } = yield* Effect.flatten(Holds);
		const copy = kept.get(source)?.get(key);
		if (copy && copy.address !== failed && performance.now() - copy.at < KEPT_FOR) return copy;
		const answer = yield* Deferred.make<SmallCopy, FileFailure>();
		const together = waiting.get(source);
		if (together && together.length < AT_ONCE) together.push({ id, key, answer });
		else {
			const wanted = [{ id, key, answer }];
			waiting.set(source, wanted);
			yield* Effect.forkDetach(send(source, wanted));
		}
		return yield* Deferred.await(answer);
	});

	return (id: string, key: string, failed: string) => {
		const untilReachable: ReturnType<typeof find> = Effect.catchIf(
			find(id, key, failed),
			({ _tag }) => _tag === 'Unknown',
			() => Effect.sleep(RETRY).pipe(Effect.andThen(tabIsShown), Effect.andThen(untilReachable))
		);
		return Effect.orElseSucceed(untilReachable, () => ({ address: null, at: 0 }));
	};
};
