import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button } from './testing/app.ts';
import { GUEST } from './testing/board.ts';
import { openForms } from './testing/forms.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const parcels = Effect.gen(function* () {
	const { client, visit } = yield* openForms;
	const sent = yield* Effect.forEach(
		[
			['Cup', true, false],
			['Lamp', true, true],
			['Sofa', false, true]
		] as const,
		([name, fragile, oversized]) =>
			client.CreateParcel({ id: name, name, fragile, oversized, insured: false, signed: true })
	);
	const atLeast = sent.flatMap(({ commits }) => commits);
	yield* client.ParcelCount({ search: '', filters: {} }, { atLeast });
	return visit;
});

const group = (name: string) => HtmlLocator.role('radiogroup', { name });
const answer = (name: string, text: string) =>
	Locator.inside(group(name), HtmlLocator.role('radio', { name: text }));

test('a group asks yes, no or any per field, and the address is the one of single filters', () =>
	run(
		Effect.gen(function* () {
			const visit = yield* parcels;
			const list = yield* visit('/parcels');
			yield* list.expect(button('Filter')).toBeAbsent();
			const names = () => list.rows().map((row) => /^[A-Z][a-z]+/.exec(row)?.[0]);
			const address = () => list.history.current().url;
			const press = (name: string, text: string) =>
				Effect.andThen(list.click(answer(name, text)), list.answered);
			yield* list.pressButton('Delivery: any');
			yield* list.expect(answer('Fragile', 'Any')).toHaveAttribute('aria-checked', 'true');
			yield* press('Fragile', 'Yes');
			yield* press('Oversized', 'No');
			expect(address()).toBe('/parcels?fragile=true&oversized=false');
			expect(names()).toEqual(['Cup']);
			yield* list.expect(button('Delivery: Fragile, not oversized')).toExist();

			yield* press('Fragile', 'Any');
			expect(address()).toBe('/parcels?oversized=false');
			yield* list.pressButton('Remove the filter Delivery: Not oversized');
			expect(address()).toBe('/parcels');
			expect(names()).toEqual(['Cup', 'Lamp', 'Sofa']);
		})
	));

test('one press takes back all fields of a group and leaves the other filters', () =>
	run(
		Effect.gen(function* () {
			const visit = yield* parcels;
			const list = yield* visit('/parcels?fragile=true&oversized=true&signed=true');
			expect(list.rows()).toHaveLength(1);
			yield* list.pressButton('Remove the filter Delivery: Fragile, oversized');
			expect(list.history.current().url).toBe('/parcels?signed=true');
			yield* list.expect(button('Cover: Signed')).toExist();
		})
	));

test('a group leaves out a field that a person may not see, and goes with its last one', () =>
	run(
		Effect.gen(function* () {
			const visit = yield* parcels;
			const rowsOf = Effect.fn(function* (person?: string) {
				const list = yield* visit('/parcels?signed=true', person);
				yield* list.pressButton('Delivery: any');
				const rows = list.root.all(HtmlLocator.role('radiogroup'));
				return { list, rows: rows.map(({ attrs }) => attrs?.['aria-label']) };
			});
			const office = yield* rowsOf();
			expect(office.rows).toEqual(['Fragile', 'Oversized', 'Insured']);
			yield* office.list.expect(button('Cover: Signed')).toExist();
			const guest = yield* rowsOf(GUEST);
			expect(guest.rows).toEqual(['Fragile', 'Oversized']);
			for (const word of ['Cover', 'Signed', 'Insured'])
				yield* guest.list.expect(Locator.text(word, { exact: false })).toBeAbsent();
		})
	));
