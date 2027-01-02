import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import type { Locator } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { button, surface, visit } from './testing/app.ts';
import { within } from './testing/forms.ts';
import { openVenue } from './testing/venue.ts';

const between = vi.hoisted(() => ({
	run: undefined as Effect.Effect<unknown, unknown> | undefined
}));
afterEach(() => void Object.assign(between, { run: undefined }));

vi.mock(import('../../../packages/source-domain/src/standing.ts'), async (original) => {
	const standing = await original();
	const somebodyElse = Effect.suspend(() => {
		const { run = Effect.void } = between;
		between.run = undefined;
		return Effect.orDie(run);
	});
	return {
		...standing,
		guardsWith: (person) =>
			Layer.effect(
				standing.Standings,
				Effect.gen(function* () {
					const guard = yield* standing.Standings;
					return (effect, call) => guard(Effect.andThen(somebodyElse, effect), call);
				})
			).pipe(Layer.provide(standing.guardsWith(person)))
	};
});

const name = within(HtmlLocator.label('Name'));
const seats = within(HtmlLocator.label('Seats'));
const place = within(HtmlLocator.role('combobox', { name: /^Location/ }));
const alert = within(HtmlLocator.role('alert'));
const choice = within(HtmlLocator.role('button', { name: /^(Use|Keep) / }));
const save = within(button('Save'));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const editing = Effect.gen(function* () {
	const venue = yield* openVenue;
	yield* venue.addLocation('loft', 'Loft');
	yield* venue.addLocation('pier', 'Pier');
	yield* venue.addRoom('hall', 'Hall', 'loft');
	const session = yield* visit('', {
		url: '/rooms/hall/edit',
		person: venue.idOf('office'),
		views: venue.views,
		measured: true
	});
	yield* session.answered;
	const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
	const moveTo = (name: string) =>
		Effect.andThen(press(place), press(HtmlLocator.role('option', { name })));
	const saveWhile = (changes: { readonly name?: string; readonly locationId?: string }) =>
		Effect.suspend(() => {
			between.run = venue.client.UpdateRoom({ id: 'hall', revision: 1, changes });
			return press(save);
		});
	const room = Effect.map(venue.client.RoomDetails({ id: 'hall' }), (found) => found?.record);
	return { ...session, press, moveTo, saveWhile, room };
});

test('a room that somebody else renames in the moment of a move keeps the new name', () =>
	run(
		Effect.gen(function* () {
			const page = yield* editing;
			yield* page.moveTo('Pier');
			yield* page.saveWhile({ name: 'Studio' });
			yield* page.expect(alert).toHaveText('Arlo Ashdown changed it to Studio while you typed.');
			yield* page.expect(name).toHaveValue('Studio');
			yield* page.expect(place).toHaveText('Pier');
			yield* page.expect(choice).toBeAbsent();
			expect(yield* page.room).toMatchObject({ name: 'Studio', locationId: 'loft' });
			yield* page.press(save);
			yield* page.expect(surface).toBeAbsent();
			expect(yield* page.room).toMatchObject({ name: 'Studio', locationId: 'pier' });
		})
	));

test('a room that somebody else moves in the moment of a new name stays where they put it', () =>
	run(
		Effect.gen(function* () {
			const page = yield* editing;
			yield* page.type(name, 'Studio');
			yield* page.type(seats, '9');
			yield* page.saveWhile({ locationId: 'pier' });
			yield* page.expect(alert).toHaveText('Arlo Ashdown changed it to Pier while you typed.');
			yield* page.expect(place).toHaveText('Pier');
			yield* page.expect(name).toHaveValue('Studio');
			yield* page.expect(choice).toBeAbsent();
			yield* page.press(save);
			yield* page.expect(surface).toBeAbsent();
			expect(yield* page.room).toMatchObject({ name: 'Studio', locationId: 'pier', seats: 9 });
		})
	));

test('a name that two people change waits for a choice, and a second save keeps the own one', () =>
	run(
		Effect.gen(function* () {
			const page = yield* editing;
			yield* page.type(name, 'Salon');
			yield* page.saveWhile({ name: 'Studio', locationId: 'pier' });
			yield* page.expect(name).toHaveValue('Salon');
			yield* page.expect(place).toHaveText('Pier');
			yield* page.expect(within(button('Use Studio for name'))).toExist();
			yield* page.press(save);
			yield* page.expect(surface).toBeAbsent();
			expect(yield* page.room).toMatchObject({ name: 'Salon', locationId: 'pier' });
		})
	));
