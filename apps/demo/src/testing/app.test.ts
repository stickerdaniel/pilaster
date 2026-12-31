import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { visit } from './app.ts';
import { deskIn, houseWith, SMALL } from './house.ts';
import { startDemo } from './server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 1) };
const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const reasonOf = <A, E>(step: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(Effect.sandbox(step)), Cause.pretty);

test('a press waits for the code that the page loads for it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const asked: string[] = [];
			const answered = (body: string, tag: string) => {
				asked.push(tag);
				return body;
			};
			const session = yield* visit(url, { url: '/repairs', measured: true, changed: { answered } });
			yield* session.answered;
			yield* session.click(HtmlLocator.role('button', { name: /^Export/ }));
			yield* session.answered;
			expect(asked).toContain('RepairExport');
		})
	));

test('a page whose source sleeps on the clock of the test says so before the test runs out', () =>
	run(
		Effect.gen(function* () {
			const { arrange, pulse } = deskIn('1', {
				get: () => null,
				set: () => undefined,
				inputOf: () => undefined,
				take: () => undefined
			});
			const slow: typeof pulse = (held) => Effect.delay(pulse(held), '50 millis');
			const views = houseWith(SMALL, { arrange, pulse: slow }) as never;
			const session = yield* visit('', { url: '/rooms', measured: true, views });
			expect(yield* reasonOf(session.answered)).toContain(
				'The page waits for the clock of the test. Move it with session.wait'
			);
			yield* session.wait('250 millis');
			yield* session.answered;
		})
	));

test('a press on a name that is no key says so at once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			expect(yield* reasonOf(session.press('Save'))).toContain('"Save" is no key');
		})
	));
