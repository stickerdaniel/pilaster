import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Semaphore from 'effect/Semaphore';

export const MOVE = 'move';

export const lineOf = (refresh: Effect.Effect<void>) => {
	const oneAtATime = Semaphore.makeUnsafe(1);
	let refusals = 0;
	const inLine = Effect.fnUntraced(function* <A extends { readonly _tag: string }>(
		run: Effect.Effect<A>
	) {
		const known = refusals;
		const running = yield* Effect.suspend(() => (known === refusals ? run : Effect.interrupt)).pipe(
			Effect.tap(({ _tag }) =>
				Effect.sync(() => {
					if (_tag !== 'Saved') refusals += 1;
				})
			),
			oneAtATime.withPermits(1),
			Effect.forkDetach
		);
		const leaving = Effect.forkDetach(Effect.andThen(Fiber.await(running), refresh));
		return yield* Effect.onInterrupt(Fiber.join(running), () => leaving);
	});
	return <Asked extends { readonly form: string }, A extends { readonly _tag: string }>(
			run: (asked: Asked) => Effect.Effect<A>
		) =>
		(asked: Asked) =>
			asked.form === MOVE ? inLine(run(asked)) : run(asked);
};
