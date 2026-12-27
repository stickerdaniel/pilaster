import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';

export const makeTime = Effect.map(Clock.clockWith(Effect.succeed), (real) => {
	let ahead = 0;
	let jumped = Deferred.makeUnsafe<void>();
	const now = () => real.currentTimeMillisUnsafe() + ahead;
	const sleepUntil = (due: number): Effect.Effect<void> =>
		Effect.suspend(() => {
			const left = due - now();
			return left <= 0
				? Effect.void
				: Effect.raceFirst(real.sleep(Duration.millis(left)), Deferred.await(jumped)).pipe(
						Effect.andThen(sleepUntil(due))
					);
		});
	const clock: Clock.Clock = {
		currentTimeMillisUnsafe: now,
		currentTimeMillis: Effect.sync(now),
		currentTimeNanosUnsafe: () => BigInt(now()) * 1_000_000n,
		currentTimeNanos: Effect.sync(() => BigInt(now()) * 1_000_000n),
		monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
		monotonicTimeNanos: real.monotonicTimeNanos,
		sleep: (duration) => Effect.suspend(() => sleepUntil(now() + Duration.toMillis(duration)))
	};
	const jump = (by: Duration.Input) =>
		Effect.sync(() => {
			ahead += Duration.toMillis(by);
			const before = jumped;
			jumped = Deferred.makeUnsafe<void>();
			Deferred.doneUnsafe(before, Effect.void);
		});
	return { clock, now, jump };
});
