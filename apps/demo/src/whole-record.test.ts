import * as Effect from 'effect/Effect';
import { Locator } from 'effect/ui/testing';
import { beforeEach, expect, test, vi } from 'vitest';
import { button, surface } from './testing/app.ts';
import { GUEST, tripChecks } from './testing/board.ts';
import { alert, input, openForms, within } from './testing/forms.ts';

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
	tripChecks.current = true;
});

const ENDS = 'A trip ends after it starts.';
const UNSEEN = 'This does not fit with a value that you may not see.';
const trip = { id: 'sea', name: 'Sea', note: '', from: 3, to: 9, budget: 731, spent: 0 };
const stored = Effect.gen(function* () {
	const { client, visit } = yield* openForms;
	const atLeast = yield* client.CreateTrip(trip);
	yield* client.TripDetails({ id: 'sea' }, { atLeast });
	const record = Effect.map(client.TripDetails({ id: 'sea' }), (found) => found?.record);
	return { client, visit, record };
});
const text = (words: string) => within(Locator.text(words, { exact: false }));

test('a form says at its field what the check refuses, before it sends, and the server says the same', () =>
	Effect.gen(function* () {
		const { client, sent, visit } = yield* openForms;
		const session = yield* visit('/trips/new');
		yield* session.type(input('Name (optional)'), 'Lake');
		yield* session.type(input('From'), '7');
		yield* session.submit('Create trip');
		yield* session.expect(text(ENDS)).toBeAbsent();
		yield* session.type(input('Spent'), '0');
		yield* session.type(input('To'), '5');
		yield* session.submit('Create trip');
		yield* session.expect(text(ENDS)).toExist();
		yield* session.expect(input('To')).toHaveAttribute('aria-invalid', 'true');
		yield* session.expect(input('From')).toHaveAttribute('aria-invalid', false);
		expect(sent).toEqual([]);
		yield* session.type(input('To'), '8');
		yield* session.submit('Create trip');
		expect(sent).toEqual(['Create']);
		yield* session.expect(surface).toBeAbsent();
		expect(yield* Effect.flip(client.CreateTrip({ ...trip, id: 'x', to: 1 }))).toMatchObject({
			_tag: 'RecordUnfit',
			problems: [{ fields: ['to'], text: ENDS }]
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('a check that names no field speaks beside the form, and the form stays open for a change', () =>
	Effect.gen(function* () {
		const { client, visit, record } = yield* stored;
		const reason = 'The note says more than the name.';
		const session = yield* visit('/trips/sea/edit');
		yield* session.type(input('Note (optional)'), 'Sea');
		yield* session.submit('Save');
		yield* session.expect(alert).toHaveText(`Sea was not saved${reason}`);
		const changes = { note: 'Sea' };
		expect(
			yield* Effect.flip(client.UpdateTrip({ id: 'sea', revision: 1, changes }))
		).toMatchObject({ _tag: 'RecordUnfit', problems: [{ fields: [], text: reason }] });
		expect(yield* record).toMatchObject({ note: '', revision: 1 });
		yield* session.expect(input('Note (optional)')).toHaveAttribute('readonly', false);
		yield* session.type(input('Note (optional)'), 'Beach');
		yield* session.submit('Save');
		expect(yield* record).toMatchObject({ note: 'Beach', revision: 2 });
	}).pipe(Effect.scoped, Effect.runPromise));

test('the answer of an own command that breaks the check is refused', () =>
	Effect.gen(function* () {
		const { visit, record } = yield* stored;
		const session = yield* visit('/trips/sea');
		yield* session.press('Extend');
		yield* session.type(input('Days'), '-9');
		yield* session.submit('Extend trip');
		yield* session.expect(alert).toHaveText(`Sea was not updated${ENDS}`);
		expect(yield* record).toMatchObject({ to: 9, revision: 1 });
		yield* session.expect(input('Days')).toHaveAttribute('readonly', false);
		yield* session.type(input('Days'), '2');
		yield* session.submit('Extend trip');
		expect(yield* record).toMatchObject({ to: 11 });
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action without an input offers only to close after a refusal', () =>
	Effect.gen(function* () {
		const { visit } = yield* stored;
		const session = yield* visit('/trips/sea');
		yield* session.press('Shorten');
		yield* session.submit('Shorten trip');
		yield* session.expect(alert).toHaveText(`Sea was not updated${ENDS}`);
		yield* session.expect(within(button('Shorten trip'))).toBeAbsent();
		yield* session.expect(within(button('Close'))).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a check that reads a hidden value is refused without that value, and a locked one with the text', () =>
	Effect.gen(function* () {
		const { visit, record } = yield* stored;
		const session = yield* visit('/trips/sea/edit', GUEST);
		yield* session.type(input('Spent'), '900');
		yield* session.submit('Save');
		yield* session.expect(text(UNSEEN)).toExist();
		yield* session.expect(input('Spent')).toHaveAttribute('aria-invalid', 'true');
		yield* session.expect(Locator.text('731', { exact: false })).toBeAbsent();
		yield* session.type(input('Spent'), '700');
		yield* session.expect(input('From')).toHaveAttribute('readonly', '');
		yield* session.type(input('To'), '2');
		yield* session.submit('Save');
		yield* session.expect(text(ENDS)).toExist();
		yield* session.type(input('To'), '4');
		yield* session.submit('Save');
		yield* session.expect(surface).toBeAbsent();
		expect(yield* record).toMatchObject({ spent: 700, to: 4 });
		const office = yield* visit('/trips/sea/edit');
		yield* office.type(input('Spent'), '900');
		yield* office.submit('Save');
		yield* office.expect(text('The budget is 731 coins.')).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a check reads the newest value of a locked field that changed while the form was open', () =>
	Effect.gen(function* () {
		const { client, visit, record } = yield* stored;
		const session = yield* visit('/trips/sea/edit', GUEST);
		yield* session.streamed;
		yield* session.type(input('Note (optional)'), 'Bring boots');
		const atLeast = yield* client.UpdateTrip({ id: 'sea', revision: 1, changes: { from: 1 } });
		yield* client.TripDetails({ id: 'sea' }, { atLeast });
		yield* session.streamed;
		yield* session.expect(input('From')).toHaveValue('1');
		yield* session.type(input('To'), '2');
		yield* session.submit('Save');
		yield* session.expect(surface).toBeAbsent();
		expect(yield* record).toMatchObject({ from: 1, to: 2, note: 'Bring boots' });
	}).pipe(Effect.scoped, Effect.runPromise));

test('an old record that breaks the check takes every change that leaves its fields alone', () =>
	Effect.gen(function* () {
		tripChecks.current = false;
		const { client, visit } = yield* openForms;
		const atLeast = yield* client.CreateTrip({ ...trip, to: 1 });
		yield* client.TripDetails({ id: 'sea' }, { atLeast });
		tripChecks.current = true;
		const session = yield* visit('/trips/sea');
		yield* session.press('Edit');
		yield* session.type(input('Name (optional)'), 'Ocean');
		yield* session.submit('Save');
		yield* session.expect(surface).toBeAbsent();
		yield* session.press('Edit');
		yield* session.type(input('To'), '2');
		yield* session.submit('Save');
		yield* session.expect(text(ENDS)).toExist();
		const change = (to: number) => client.UpdateTrip({ id: 'sea', revision: 2, changes: { to } });
		expect(yield* Effect.flip(change(2))).toMatchObject({ _tag: 'RecordUnfit' });
		const changed = yield* change(5);
		const found = yield* client.TripDetails({ id: 'sea' }, { atLeast: changed });
		expect(found?.record).toMatchObject({ name: 'Ocean', to: 5 });
	}).pipe(Effect.scoped, Effect.runPromise));
