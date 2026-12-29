import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schedule from 'effect/Schedule';
import * as Stream from 'effect/Stream';
import type { ImportSource } from '#repo/core/internal';
import { askedOf, lengthOf, settle, type Book, type Row } from './book.ts';
import { paced } from './pace.ts';

export type Trouble = 'right' | 'unanswered';

const [MOST_ROWS, MOST_LENGTH, AT_ONCE] = [500, 300_000, 2];
export const ANSWERED_WITHIN = '30 seconds';
export const isLost = ({ _tag }: { readonly _tag: string }) =>
	_tag === 'Unknown' || _tag === 'TimedOut';

export const patiently = <A, E extends { readonly _tag: string }, R>(
	call: Effect.Effect<A, E, R>
) =>
	call.pipe(
		Effect.timeoutOrElse({
			duration: ANSWERED_WITHIN,
			orElse: () => Effect.fail({ _tag: 'Unknown' } as const)
		}),
		Effect.retry({
			while: isLost,
			times: 3,
			schedule: Schedule.exponential('1 second')
		})
	);

export const troubleOf = (failure: { readonly _tag: string }): Trouble =>
	isLost(failure) ? 'unanswered' : 'right';

export type Step = { readonly left: number } | { readonly trouble: Trouble };

export const checked = (
	book: Book,
	ask: (rows: Parameters<ImportSource['check']>[1]) => ReturnType<ImportSource['check']>
): Stream.Stream<Step> =>
	Stream.callback<Step>((queue) => {
		const waiting = [...book.open];
		const pace = paced();
		let at = 0;
		const next = () => {
			const batch: Row[] = [];
			let length = 0;
			for (; at < waiting.length && batch.length < MOST_ROWS; at += 1) {
				const row = waiting[at] as Row;
				length += lengthOf(row);
				if (batch.length > 0 && length > MOST_LENGTH) break;
				batch.push(row);
			}
			return batch;
		};
		const answer = Effect.fnUntraced(function* (batch: readonly Row[]) {
			let left = batch;
			while (left.length > 0) {
				yield* pace.rest;
				const answers = yield* ask(left.map((row) => askedOf(book, row)));
				yield* pace.rest;
				left = left.filter((row, at) => {
					const found = answers[at];
					return found !== undefined && settle(book, row, found) === 'again';
				});
			}
		});
		const work = Effect.gen(function* () {
			for (;;) {
				const batch = next();
				if (batch.length === 0) return;
				yield* answer(batch);
				Queue.offerUnsafe(queue, { left: book.open.size });
			}
		});
		return Effect.all(
			Array.from({ length: AT_ONCE }, () => work),
			{ concurrency: AT_ONCE, discard: true }
		).pipe(
			Effect.match({
				onSuccess: () => undefined,
				onFailure: (failure) => {
					Queue.offerUnsafe(queue, { trouble: troubleOf(failure) });
				}
			}),
			Effect.andThen(Queue.end(queue))
		);
	});
