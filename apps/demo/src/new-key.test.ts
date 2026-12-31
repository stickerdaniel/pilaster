import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const RECEPTION = '10';
const [room] = set.rooms as [(typeof set.rooms)[number]];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const pressed = Effect.fn(function* (url: string, key: string, person?: string) {
	const demo = yield* startDemo(few);
	const session = yield* visit(demo.url, { url, ...(person !== undefined && { person }) });
	yield* session.answered;
	yield* session.press(key);
	return session;
});

test.each(['c', 'C'])('%s opens the form of the button "New room"', (key) =>
	run(
		Effect.gen(function* () {
			const session = yield* pressed('/rooms', key);
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('dialog', { name: 'New room' })).toExist();
			expect(session.history.current().url).toBe('/rooms/new');
		})
	)
);

test.each([
	['a list whose records they may not make', '/rooms', 'New room', RECEPTION],
	['the archived locations', '/locations?archived=true', 'New location', undefined]
])('a person finds neither the button nor the key on %s', (_, url, name, person) =>
	run(
		Effect.gen(function* () {
			const session = yield* pressed(url, 'c', person);
			yield* session.play.expectIgnored();
			yield* session.expect(button(name)).toBeAbsent();
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe(url);
		})
	)
);

test('the key opens nothing on the page of a record, where several lists have a button', () =>
	run(
		Effect.gen(function* () {
			const session = yield* pressed(`/rooms/${room.id}`, 'c');
			yield* session.play.expectIgnored();
			yield* session.expect(button('New booking')).toExist();
			yield* session.expect(surface).toBeAbsent();
		})
	));
