import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';

const timeOver = (speed: number) => (real: Clock.Clock) => {
	const began = real.currentTimeMillisUnsafe();
	let ahead = 0;
	let jumped = Deferred.makeUnsafe<void>();
	const now = () => Math.floor(began + (real.currentTimeMillisUnsafe() - began) * speed) + ahead;
	const sleepUntil = (due: number): Effect.Effect<void> =>
		Effect.suspend(() => {
			const left = due - now();
			return left <= 0
				? Effect.void
				: Effect.raceFirst(real.sleep(Duration.millis(left / speed)), Deferred.await(jumped)).pipe(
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
};

export const makeTimeAt = (speed: number) =>
	Effect.map(Clock.clockWith(Effect.succeed), timeOver(speed));
export const makeTime = makeTimeAt(1);
