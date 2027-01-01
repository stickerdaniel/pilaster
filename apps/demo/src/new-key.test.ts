import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayOpenRooms } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';
import { readsWith, sourceOf } from './testing/street.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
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

const text = { id: Schema.String, name: Schema.String };
class AddCrate extends Domain.Command('AddCrate', { middleware: [MayOpenRooms], input: text }) {}
class Crates extends Admin.Resource('Crates', {
	schema: Schema.Struct(text),
	right: MayOpenRooms,
	reads: readsWith(MayOpenRooms),
	title: 'name',
	create: Admin.Action('Create', { command: AddCrate, right: MayOpenRooms, title: 'Create crate' })
}) {}
class CrateAdmin extends Admin.Panel('CrateAdmin', {
	serves: { commands: [AddCrate] },
	resources: [Crates]
}) {}

test.each([
	['opens the form', { _tag: 'Open' }, false],
	['opens nothing while the button is blocked', { _tag: 'Blocked', reason: { _tag: 'Full' } }, true]
])('the key %s', (_, create, isBlocked) =>
	run(
		Effect.gen(function* () {
			const views = pagesOf(CrateAdmin, {
				title: 'Crates',
				fieldTypes,
				sources: Layer.succeed(queriesOf(Crates).Source, {
					...sourceOf('Crates', [{ id: 'oak', name: 'Oak' }], []),
					available: Effect.succeed({ Create: create })
				} as never),
				person: personWith,
				holds,
				account: ({ name }) => ({ name, detail: '' })
			});
			const session = yield* visit('', { url: '/crates', views });
			yield* session.answered;
			yield* session
				.expect(button('New crate'))
				.toHaveAttribute('aria-disabled', isBlocked ? 'true' : false);
			yield* session.press('c');
			if (isBlocked) yield* session.play.expectIgnored();
			else yield* session.answered;
			expect(session.root.all(surface)).toHaveLength(isBlocked ? 0 : 1);
		})
	)
);
