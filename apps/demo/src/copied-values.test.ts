import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface, type visit } from './testing/app.ts';
import { input, picker } from './testing/forms.ts';
import { openDock } from './testing/pallets.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
const press = (session: Session, target: Locator.Locator) =>
	Effect.andThen(session.click(target), session.answered);

const PACKED = Date.UTC(2020, 0, 2);
const OLD = {
	id: 'old',
	name: 'Old pallet',
	code: 'CODE-OF-OLD',
	depotId: 'north',
	nextId: 'south',
	stopIds: ['south'],
	loads: [{ id: 'bolts', name: 'Bolts', packedAt: PACKED }]
};
const COPY = '/pallets/new?copy-of=old';

const stocked = Effect.gen(function* () {
	const dock = yield* openDock;
	const { client } = dock;
	yield* client.CreateDepot({ id: 'north', name: 'North' });
	yield* client.CreateDepot({ id: 'south', name: 'South' });
	const { commits: atLeast } = yield* client.CreatePallet(OLD);
	yield* client.PalletDetails({ id: OLD.id }, { atLeast });
	const made = Effect.map(
		client.PalletPage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 25,
			after: null
		}),
		({ entries }) => entries.map(({ record }) => record).filter(({ id }) => id !== OLD.id)
	);
	return { ...dock, made };
});

test('a copy gets a code and a time of its own where each new record does, in its parts too', () =>
	run(
		Effect.gen(function* () {
			const { open, made } = yield* stocked;
			const session = yield* open(COPY);
			yield* session.expect(input('Code (optional)')).toHaveValue('');
			yield* press(session, button('Create pallet'));
			const [copy] = yield* made;
			expect(copy).toMatchObject({ name: OLD.name, loads: [{ name: 'Bolts' }] });
			expect(copy?.code).toMatch(/^.{36}$/);
			expect(copy?.loads?.[0]?.packedAt).toBeGreaterThan(PACKED);
		})
	));

test('a relation stays out where the person may not open its list, and the copy is saved', () =>
	run(
		Effect.gen(function* () {
			const { open, made } = yield* stocked;
			const session = yield* open(COPY, 'reception');
			yield* session.expect(picker('Depot (optional)')).toHaveText('North');
			yield* press(session, button('Create pallet'));
			yield* session.expect(surface).toBeAbsent();
			expect(yield* made).toMatchObject([{ depotId: 'north', nextId: null, stopIds: [] }]);
		})
	));

test('a save does not wait for a list that the person may not open', () =>
	run(
		Effect.gen(function* () {
			const { open, made } = yield* stocked;
			const session = yield* open('/pallets/new', 'reception');
			yield* session.type(input('Name (optional)'), 'New pallet');
			yield* session.click(picker('Depot (optional)'));
			yield* session.answered;
			yield* press(session, HtmlLocator.role('option', { name: 'North' }));
			yield* press(session, button('Create pallet'));
			yield* session.expect(surface).toBeAbsent();
			expect(yield* made).toMatchObject([{ name: 'New pallet', depotId: 'north', nextId: null }]);
		})
	));

test('"Create another" gives each copy new parts after the old record was deleted', () =>
	run(
		Effect.gen(function* () {
			const { client, open, made } = yield* stocked;
			const session = yield* open(COPY);
			yield* session.click(HtmlLocator.role('checkbox', { name: 'Create another' }));
			yield* client.ArchivePallet({ id: OLD.id });
			const { commits: atLeast } = yield* client.DeletePallet({ id: OLD.id });
			yield* client.PalletDetails({ id: OLD.id }, { atLeast });
			for (const name of ['One', 'Two', 'Three']) {
				yield* session
					.expect(Locator.inside(surface, Locator.text('Copy of Old pallet')))
					.toExist();
				yield* session.type(input('Name (optional)'), name);
				yield* press(session, button('Create pallet'));
			}
			const copies = yield* made;
			expect(copies.map(({ name }) => name).toSorted()).toEqual(['One', 'Three', 'Two']);
			const ids = copies.flatMap(({ loads = [] }) => loads.map(({ id }) => id));
			expect(new Set(ids).size).toBe(3);
		})
	));
