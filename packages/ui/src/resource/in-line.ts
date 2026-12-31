import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Semaphore from 'effect/Semaphore';

export const MOVE = 'move';

export const lineOf =
	(refresh: Effect.Effect<void>) =>
	<Asked extends { readonly form: string }, A extends { readonly _tag: string }>(
		run: (asked: Asked) => Effect.Effect<A>
	) => {
		const oneAtATime = Semaphore.makeUnsafe(1);
		let refusal: { readonly answer: A } | undefined;
		const send = (asked: Asked) =>
			Effect.tap(run(asked), (answer) =>
				Effect.sync(() => {
					if (answer._tag !== 'Saved') refusal = { answer };
				})
			);
		const inLine = Effect.fnUntraced(function* (asked: Asked) {
			const known = refusal;
			const running = yield* Effect.suspend(() =>
				!refusal || refusal === known ? send(asked) : Effect.succeed(refusal.answer)
			).pipe(oneAtATime.withPermits(1), Effect.forkDetach);
			const leaving = Effect.forkDetach(Effect.andThen(Fiber.await(running), refresh));
			return yield* Effect.onInterrupt(Fiber.join(running), () => leaving);
		});
		return (asked: Asked) => (asked.form === MOVE ? inLine(asked) : run(asked));
	};
