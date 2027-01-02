import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { fieldTypes } from '#repo/fields';
import { bindFields } from '#repo/fields/internal';
import { entryOf, kitOf } from '#repo/ui/internal';
import { holds } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { button, surface } from './testing/app.ts';
import { input, within } from './testing/forms.ts';
import { harbourAt, openHarbour, PEOPLE, type Role } from './testing/harbour.ts';

const START = Date.UTC(2027, 0, 6, 9);
const OLD = {
	name: 'Gull',
	berth: '',
	crew: 0,
	note: '',
	permit: '',
	fee: 0,
	motto: { en: '', de: '' },
	legs: [
		{ id: 'first', port: '', days: 0 },
		{ id: 'second', port: 'Oslo', days: 0 }
	],
	start: START,
	end: START + 3_600_000
};
const SENTENCES = {
	fields: 'Enter a berth.',
	record: 'A boat without crew needs a berth.'
};

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const toast = Locator.attr('data-slot', 'toast');
const save = within(button('Save'));
const named = (name: RegExp) => HtmlLocator.role('button', { name });

describe.each(['fields', 'record'] as const)('after a stricter check of the %s', (checks) => {
	const berth = input(checks === 'fields' ? 'Berth' : 'Berth (optional)');
	const openedWith = Effect.fnUntraced(function* (boat: typeof OLD) {
		const serve = yield* openHarbour;
		const first = yield* serve('first');
		yield* first.client.CreateBoat({ ...boat, id: 'a' });
		yield* first.stop;
		const { client, open } = yield* serve(checks);
		const visit = Effect.fnUntraced(function* (url: string, role: Role = 'office') {
			const session = yield* open(url, role);
			const press = (at: Parameters<typeof session.click>[0]) =>
				Effect.andThen(session.click(at), session.answered);
			return {
				...session,
				press,
				says: () => session.root.all(surface).map(Locator.textOf).join()
			};
		});
		const stored = Effect.map(client.BoatDetails({ id: 'a' }), (found) => found?.record);
		return { client, visit, stored };
	});
	const opened = openedWith(OLD);

	test.each(['office', 'reception'] as const)(
		'a person of the %s saves another field of an old record',
		(role) =>
			run(
				Effect.gen(function* () {
					const { visit, stored } = yield* opened;
					const page = yield* visit('/boats/a/edit', role);
					yield* page.type(input('Name'), 'Tern');
					yield* page.press(save);
					yield* page.expect(toast).toHaveText(/^Tern saved/);
					expect(yield* stored).toMatchObject({ ...OLD, name: 'Tern' });
				})
			)
	);

	test('a person who empties the field reads the new check at it', () =>
		run(
			Effect.gen(function* () {
				const { client, visit, stored } = yield* opened;
				yield* client.UpdateBoat({ id: 'a', revision: 1, changes: { berth: 'North' } });
				const page = yield* visit('/boats/a/edit');
				yield* page.type(berth, '');
				yield* page.press(save);
				expect(page.says()).toContain(SENTENCES[checks]);
				expect(yield* stored).toMatchObject({ berth: 'North' });
			})
		));

	test('"Undo" leaves the new value and says what the old one lacks', () =>
		run(
			Effect.gen(function* () {
				const { visit, stored } = yield* opened;
				const page = yield* visit('/boats/a/edit');
				yield* page.type(berth, 'North');
				yield* page.press(save);
				yield* page.press(named(/^Undo/));
				const title = checks === 'fields' ? 'Berth stays North' : 'The change stays';
				yield* page.expect(Locator.text(title)).toExist();
				yield* page.expect(Locator.text(SENTENCES[checks])).toExist();
				expect(yield* stored).toMatchObject({ berth: 'North' });
			})
		));

	test('"Go back to this" leaves the new value and says what the old one lacks', () =>
		run(
			Effect.gen(function* () {
				const { client, visit, stored } = yield* opened;
				yield* client.UpdateBoat({ id: 'a', revision: 1, changes: { berth: 'North' } });
				const page = yield* visit('/boats/a');
				yield* page.press(named(/^Go back to this/));
				yield* page.press(within(named(/^Bring back/)));
				expect(page.says()).toContain(SENTENCES[checks]);
				expect(yield* stored).toMatchObject({ berth: 'North' });
			})
		));

	test('a copy shows the old values and is saved once they fit', () =>
		run(
			Effect.gen(function* () {
				const legs = [{ id: 'first', port: '', days: 2 }];
				const boat = { ...OLD, note: 'n', permit: 'p', fee: 1, motto: { en: 'e', de: '' }, legs };
				const { client, visit, stored } = yield* openedWith(boat);
				const boats = Effect.map(
					client.BoatPage({
						search: '',
						filters: {},
						sort: { by: 'name', descending: false },
						after: null,
						take: 5
					}),
					({ entries }) => entries.map(({ record }) => [record.name, record.berth, record.crew])
				);
				const page = yield* visit('/boats/new?copy-of=a');
				yield* page.expect(input('Crew')).toHaveValue('0');
				yield* page.type(input('Name'), 'Tern');
				yield* page.press(button('Create boat'));
				expect(page.says()).toContain(SENTENCES[checks]);
				expect(yield* boats).toEqual([['Gull', '', 0]]);
				yield* page.type(berth, 'North');
				yield* page.type(input('Crew'), '4');
				yield* page.press(button('Create boat'));
				if (checks === 'fields') {
					expect(yield* boats).toHaveLength(1);
					yield* page.type(input('Port'), 'Bergen');
					yield* page.press(button('Create boat'));
				}
				expect(yield* boats).toEqual([
					['Gull', '', 0],
					['Tern', 'North', 4]
				]);
				expect(yield* stored).toMatchObject({ berth: '', crew: 0, legs });
			})
		));

	test('a person archives an old record and brings it back', () =>
		run(
			Effect.gen(function* () {
				const { visit, stored } = yield* opened;
				const page = yield* visit('/boats/a');
				yield* page.press(button('Archive'));
				expect(yield* stored).toMatchObject({ archived: true });
				yield* page.press(button('Restore'));
				expect(yield* stored).toMatchObject({ archived: false, berth: '' });
			})
		));
});

test('"Undo" of two fields names the reason of each', () =>
	run(
		Effect.gen(function* () {
			const serve = yield* openHarbour;
			const first = yield* serve('first');
			yield* first.client.CreateBoat({ ...OLD, id: 'a' });
			yield* first.stop;
			const session = yield* (yield* serve('fields')).open('/boats/a/edit');
			const press = (at: Parameters<typeof session.click>[0]) =>
				Effect.andThen(session.click(at), session.answered);
			yield* session.type(input('Berth'), 'North');
			yield* session.type(input('Crew'), '4');
			yield* press(save);
			yield* press(named(/^Undo/));
			yield* session
				.expect(
					Locator.text('Berth: Enter a berth. Crew: Enter a value greater than or equal to 1.')
				)
				.toExist();
		})
	));

test('a changed part is checked in the fields that the person changed', () =>
	run(
		Effect.gen(function* () {
			const serve = yield* openHarbour;
			const first = yield* serve('first');
			yield* first.client.CreateBoat({ ...OLD, id: 'a' });
			yield* first.stop;
			const { client, open } = yield* serve('fields');
			const session = yield* open('/boats/a/edit');
			const press = (at: Parameters<typeof session.click>[0]) =>
				Effect.andThen(session.click(at), session.answered);
			yield* press(within(named(/Untitled/)));
			yield* session.type(input('Days'), '3');
			yield* press(save);
			yield* session.expect(toast).toHaveText(/^Gull saved/);
			const found = yield* client.BoatDetails({ id: 'a' });
			expect(found?.record.legs).toMatchObject([{ port: '', days: 3 }, { port: 'Oslo' }]);
		})
	));

test('a list with an old part takes no second part that its check refuses', () =>
	run(
		Effect.gen(function* () {
			const serve = yield* openHarbour;
			const first = yield* serve('first');
			yield* first.client.CreateBoat({ ...OLD, id: 'a' });
			yield* first.stop;
			const { client, open } = yield* serve('fields');
			const session = yield* open('/boats/a/edit');
			const press = (at: Parameters<typeof session.click>[0]) =>
				Effect.andThen(session.click(at), session.answered);
			yield* press(button('Add leg'));
			yield* session.type(input('Port'), 'Oslo');
			yield* session.type(input('Days'), '3');
			yield* press(save);
			yield* session
				.expect(Locator.inside(surface, Locator.text('Name each port only once.')))
				.toExist();
			const found = yield* client.BoatDetails({ id: 'a' });
			expect(found?.record.legs).toEqual(OLD.legs);
		})
	));

test.each([
	['the whole old record', { ...OLD, id: 'a', revision: 1, archived: false, fee: -7, dock: 4 }],
	['a part of it', { id: 'a', name: 'Gull', berth: '', fee: -7 }]
])('a refusal that holds %s keeps a hidden value out of its text', async (_, boat) => {
	const { Boats, HarbourAdmin } = harbourAt('fields');
	const bound = bindFields(HarbourAdmin, fieldTypes);
	await bound.load(Boats);
	const setup = {
		panel: HarbourAdmin,
		fieldTypes,
		bound,
		routes: { base: () => '' },
		personOf: personWith,
		holds: (id: string) => holds(personWith(id)),
		cellsOf: () => ({})
	} as unknown as Parameters<typeof kitOf>[0];
	const kit = kitOf(setup, entryOf(setup, Boats as never));
	const open = { record: { id: 'b', name: 'Open' } } as never;
	const refusal = { _tag: 'BoatBusy', boat };
	const veil = kit.veilOf(PEOPLE.reception.id, [open], refusal);
	expect(veil.over(refusal).boat.fee).toBeUndefined();
});
