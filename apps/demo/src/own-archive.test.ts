import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button } from './testing/app.ts';
import { GUEST, openYard } from './testing/crates.ts';

const shown = (text: string) => Locator.text(text, { exact: false });
const badge = Locator.attr('data-slot', 'badge');

test('an action of the project archives in the place of Archive, and Undo brings the record back', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openYard;
		const { commits } = yield* client.CreatePallet({ id: 'euro', name: 'Euro pallet' });
		yield* client.PalletDetails({ id: 'euro' }, { atLeast: commits });

		const guest = yield* open('/pallets/euro', GUEST);
		yield* guest.expect(shown('Euro pallet')).toExist();
		yield* guest.expect(button('Archive')).toBeAbsent();
		yield* guest.expect(button('Put away')).toBeAbsent();

		const office = yield* open('/pallets/euro');
		yield* office.expect(button('Archive')).toBeAbsent();
		yield* office.click(button('Put away'));
		yield* office.answered;
		yield* office.expect(shown('Euro pallet archived')).toExist();
		yield* office.expect(badge).toHaveText('Archived');
		yield* office.expect(button('Put away')).toBeAbsent();
		yield* office.click(button('Undo'));
		yield* office.answered;
		yield* office.expect(shown('Euro pallet is restored')).toExist();
		yield* office.expect(badge).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('Undo after an own way to archive takes the own way back, and an opposite that the server may refuse has no Undo', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openYard;
		const barrel = { id: 'oak', name: 'Oak barrel', full: false };
		const { commits } = yield* client.CreateBarrel(barrel);
		yield* client.BarrelDetails({ id: 'oak' }, { atLeast: commits });
		const page = yield* open('/barrels/oak');
		const press = (name: string) => Effect.andThen(page.click(button(name)), page.answered);

		yield* press('Fill');
		yield* page.expect(shown('Oak barrel is filled')).toExist();
		yield* page.expect(button('Undo')).toBeAbsent();
		yield* press('Tap');
		yield* page.expect(shown('Oak barrel is tapped')).toExist();
		yield* page.expect(button('Undo')).toBeAbsent();

		yield* press('Discard');
		yield* page.expect(shown('Oak barrel is discarded')).toExist();
		yield* page.expect(button('Undo')).toBeAbsent();
		yield* press('Roll out');

		yield* press('Roll in');
		yield* page.expect(badge).toHaveText('Archived');
		yield* press('Undo');
		yield* page.expect(shown('Oak barrel is rolled out')).toExist();
		yield* page.expect(badge).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a record from before stays in the list "Archived", also when nothing archives any more', () =>
	Effect.gen(function* () {
		const { client, archivedBefore, open } = yield* openYard;
		const { commits } = yield* client.CreateRamp({ id: 'north', name: 'North ramp' });
		yield* client.RampDetails({ id: 'north' }, { atLeast: commits });
		yield* archivedBefore('south', 'South ramp');

		const list = yield* open('/ramps');
		yield* list.expect(shown('North ramp')).toExist();
		yield* list.expect(shown('South ramp')).toBeAbsent();
		const both = HtmlLocator.role('navigation', { name: 'Ramps' });
		const links = list.root.all(Locator.inside(both, HtmlLocator.role('link')));
		expect(links.map(Locator.textOf)).toEqual(['Active 1', 'Archived 1']);

		const page = yield* open('/ramps/south');
		yield* page.expect(badge).toHaveText('Archived');
		yield* page.expect(button('Restore')).toExist();
		yield* page.expect(button('Archive')).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));
