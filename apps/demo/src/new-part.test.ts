import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface } from './testing/app.ts';
import { openYard } from './testing/crates.ts';
import { within } from './testing/forms.ts';

const VAN = { id: 'van', name: 'Van', driverId: null, crateId: null, spareIds: [] };
const FIRST = { id: 'first', name: 'First', seal: 'A1', crateId: 'oak' };

const inLoad = (target: Locator.Locator) =>
	within(Locator.inside(Locator.attr('data-part'), target));

const editing = Effect.gen(function* () {
	const { client, open } = yield* openYard;
	yield* client.CreateCrate({ id: 'oak', name: 'Oak crate' });
	const { commits: atLeast } = yield* client.CreateTruck({ ...VAN, loads: [FIRST] });
	yield* client.TruckDetails({ id: 'van' }, { atLeast });
	const session = yield* open('/trucks/van/edit');
	const press = (target: Parameters<typeof session.click>[0]) =>
		Effect.andThen(session.click(target), session.answered);
	const saved = Effect.gen(function* () {
		yield* press(within(button('Save')));
		yield* session.expect(surface).toBeAbsent();
		return (yield* client.TruckDetails({ id: 'van' }))?.record.loads;
	});
	return { session, press, saved };
});

test('a new part gets the text that its default makes when the person leaves the input empty', () =>
	Effect.gen(function* () {
		const { session, press, saved } = yield* editing;
		yield* press(within(button('Add load')));
		yield* session.type(inLoad(HtmlLocator.label('Name (optional)')), 'Second');
		yield* press(inLoad(HtmlLocator.role('combobox', { name: 'Crate' })));
		yield* press(HtmlLocator.role('option', { name: 'Oak crate' }));
		expect(yield* saved).toEqual([
			FIRST,
			{ ...FIRST, id: expect.any(String), name: 'Second', seal: expect.stringMatching(/^.{36}$/) }
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a text that the person empties in a stored part stays empty', () =>
	Effect.gen(function* () {
		const { session, press, saved } = yield* editing;
		yield* press(within(HtmlLocator.role('button', { name: /^1\s*First/ })));
		yield* session.type(inLoad(HtmlLocator.label('Seal (optional)')), '');
		expect(yield* saved).toEqual([{ ...FIRST, seal: '' }]);
	}).pipe(Effect.scoped, Effect.runPromise));
