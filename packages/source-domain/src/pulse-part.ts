import * as Effect from 'effect/Effect';

const LONGEST_WAIT = '2 seconds';

export const orLeftOut = <A, E, R>(part: Effect.Effect<A, E, R>) =>
	Effect.catchCause(part, (cause) => Effect.as(Effect.logError(cause), undefined));

export const soonOrLeftOut = <A, E, R>(part: Effect.Effect<A, E, R>) =>
	orLeftOut(Effect.timeout(part, LONGEST_WAIT));
