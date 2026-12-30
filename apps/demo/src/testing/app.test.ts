import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { visit } from './app.ts';
import { startDemo } from './server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 1) };
const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const reasonOf = <A, E>(step: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(Effect.sandbox(step)), Cause.pretty);

test('a press on a name that is no key says so at once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			expect(yield* reasonOf(session.press('Save'))).toContain('"Save" is no key');
		})
	));
