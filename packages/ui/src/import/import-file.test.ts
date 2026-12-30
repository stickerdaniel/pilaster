import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as TestClock from 'effect/testing/TestClock';
import { expect, test } from 'vitest';
import type { ImportSource } from '#repo/core/internal';
import { LateCalls } from '../resource/panel-queries.ts';
import { patiently, troubleOf } from './checking.ts';
import { sent } from './import-file.ts';

const lost = Effect.fail({ _tag: 'Unknown' });
const closed = Effect.fail({ _tag: 'NotAllowed' });

const sending = {
	id: 'import-1',
	parts: {
		count: 5,
		good: 5,
		at: (part: number) => [
			{
				line: part + 2,
				id: `${part}`,
				revision: null,
				met: [],
				values: {},
				cells: [],
				reason: null
			}
		]
	}
};

const given = (answers: (part: number, turn: number) => Effect.Effect<void, unknown>) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const arrived: string[] = [];
			const turns = new Map<number, number>();
			let [now, most] = [0, 0];
			const give = (id: string, part: number, rows: ReadonlyArray<{ readonly id: string }>) =>
				Effect.suspend(() => {
					const turn = (turns.get(part) ?? 0) + 1;
					turns.set(part, turn);
					now += 1;
					most = Math.max(most, now);
					return Effect.sleep('10 millis').pipe(
						Effect.andThen(answers(part, turn)),
						Effect.andThen(
							Effect.sync(() => {
								arrived.push(`${id} ${part} ${rows.map((row) => row.id).join()}`);
							})
						),
						Effect.ensuring(
							Effect.sync(() => {
								now -= 1;
							})
						)
					);
				});
			const fiber = yield* Effect.forkChild(
				Effect.provideService(sent(sending.id, sending.parts), LateCalls, {
					imports: { give } as unknown as ImportSource,
					isDeclared: () => true,
					whileSignedIn: (call) => call
				})
			);
			for (let pass = 0; pass < 300; pass += 1) yield* TestClock.adjust('1 second');
			const isOver = fiber.pollUnsafe() !== undefined;
			yield* Fiber.interrupt(fiber);
			return { arrived: arrived.sort(), turns, most, isOver };
		}).pipe(Effect.provide(TestClock.layer()))
	);

const ALL = [0, 1, 2, 3, 4].map((part) => `import-1 ${part} ${part}`);

test('each part goes once, and two at a time', async () => {
	const { arrived, turns, most } = await given(() => Effect.void);
	expect(arrived).toEqual(ALL);
	expect([...turns.values()]).toEqual([1, 1, 1, 1, 1]);
	expect(most).toBe(2);
});

test('a part without an answer goes again under its own number until it has arrived', async () => {
	const { arrived, turns } = await given((part, turn) =>
		part === 2 && turn < 12 ? lost : Effect.void
	);
	expect(arrived).toEqual(ALL);
	expect(turns.get(2)).toBe(12);
	expect(turns.get(1)).toBe(1);
});

test('a refused part ends the sending', async () => {
	const { arrived, turns, isOver } = await given((part) => (part === 0 ? closed : Effect.void));
	expect(isOver).toBe(true);
	expect(turns.get(0)).toBe(1);
	expect(arrived).not.toContain(ALL[4]);
});

test('a question without an answer is asked four times, and a refused one once', async () => {
	const asked = (answer: Effect.Effect<never, { readonly _tag: string }>) =>
		Effect.runPromise(
			Effect.gen(function* () {
				let turns = 0;
				const call = Effect.suspend(() => {
					turns += 1;
					return answer;
				});
				const fiber = yield* Effect.forkChild(Effect.flip(patiently(call)));
				yield* TestClock.adjust('5 minutes');
				return { turns, trouble: troubleOf(yield* Fiber.join(fiber)) };
			}).pipe(Effect.provide(TestClock.layer()))
		);
	expect(await asked(lost)).toEqual({ turns: 4, trouble: 'unanswered' });
	expect(await asked(Effect.never)).toEqual({ turns: 4, trouble: 'unanswered' });
	expect(await asked(closed)).toEqual({ turns: 1, trouble: 'right' });
});
