import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { partsChange } from '#repo/core';
import { button, surface, visit } from './testing/app.ts';
import { picker, within } from './testing/forms.ts';
import { openHall } from './testing/machines.ts';
import {
	BACKDROP,
	FIRST,
	LAMP,
	openHouse,
	PEOPLE,
	RING,
	STAND,
	type Role
} from './testing/studio.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type House = Effect.Success<typeof openHouse>;

const back = HtmlLocator.role('button', { name: /^Go back to this/ });
const backAt = (nth: number) =>
	Locator.make(`button ${nth} back`, (root) => back.all(root).slice(nth, nth + 1));
const line = (title: string) => within(HtmlLocator.role('group', { name: title }));
const box = (title: string) => within(HtmlLocator.role('checkbox', { name: title }));
const field = (title: string) => Locator.inside(line(title), Locator.tag('input'));
const send = within(HtmlLocator.role('button', { name: /^Bring back/ }));
const words = within(HtmlLocator.role('status'));

const open = Effect.fn(function* ({ views }: House, role: Role = 'office') {
	const session = yield* visit('', {
		url: '/studios/s',
		person: PEOPLE[role].id,
		views,
		measured: true
	});
	yield* session.answered;
	const texts = (at: Locator.Locator) => session.root.all(at).map(Locator.textOf);
	const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
	return {
		...session,
		texts,
		press,
		goBack: (nth = 0) => press(backAt(nth)),
		submit: () => press(within(HtmlLocator.role('button', { name: /^Bring back/ }))),
		label: () => texts(within(HtmlLocator.role('button', { name: /^Bring back/ })))[0],
		says: () => texts(words).join(' ')
	};
});

const valuesOf = ({ found }: House) => Effect.map(found(), ({ record }) => record);

const changed = Effect.gen(function* () {
	const house = yield* openHouse;
	yield* house.add();
	yield* house.change({
		capacity: 4,
		locationId: 'terrace',
		extras: partsChange(FIRST.extras, [LAMP, RING])
	});
	yield* house.change({ priceFactor: 1.5, longest: 480 }, 'reception');
	return house;
});

test('a person brings back what several people changed, with one press and one entry', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.expect(back).toHaveCount(2);
			yield* session.goBack(1);
			yield* session.expect(surface).toExist();
			yield* session
				.expect(within(HtmlLocator.role('heading', { name: /^Go back to .+\?$/ })))
				.toExist();
			yield* session.expect(line('Capacity')).toHaveText(/Today: 4.*: 12$/);
			yield* session.expect(line('Extras')).toHaveText(/Ring light.*White backdrop$/s);
			yield* session.expect(line('Location')).toHaveText(/Ember Terrace.*Amber Corridor$/);
			yield* session.expect(line('Name')).toBeAbsent();
			expect(session.label()).toBe('Bring back 5 values');
			expect(session.says()).toBe('');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text('Amber Studio saved')).toExist();
			expect(yield* valuesOf(house)).toMatchObject({
				capacity: 12,
				priceFactor: 1.25,
				longest: 180,
				locationId: 'corridor',
				extras: [LAMP, BACKDROP]
			});
			const { history } = yield* house.found();
			expect(history).toHaveLength(4);
			yield* session.expect(back).toHaveCount(3);
		})
	));

test('a value without its tick stays, and the button counts the others', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(box('Price factor'));
			expect(session.label()).toBe('Bring back 4 values');
			expect(session.says()).toBe('Price factor will stay 1.5.');
			yield* session.click(box('Capacity'));
			expect(session.says()).toBe('2 values will stay as they are today.');
			yield* session.click(box('All values'));
			expect(session.label()).toBe('Bring back 5 values');
			yield* session.click(box('All values'));
			expect(session.label()).toBe('Bring back 0 values');
			yield* session.expect(send).toHaveAttribute('aria-disabled', 'true');
			yield* session.click(box('Price factor'));
			expect(session.label()).toBe('Bring back 1 value');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({
				capacity: 4,
				priceFactor: 1.25,
				longest: 480
			});
		})
	));

test('a person corrects one value and takes the correction back', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(button('Correct capacity'));
			yield* session.expect(field('Capacity')).toHaveValue('12');
			yield* session.type(field('Capacity'), '10');
			expect(session.says()).toBe('Capacity will become 10.');
			yield* session.click(within(HtmlLocator.role('button', { name: /^Use the value of/ })));
			yield* session.expect(field('Capacity')).toHaveValue('12');
			expect(session.says()).toBe('');
			yield* session.type(field('Capacity'), '9');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 9, priceFactor: 1.25 });
		})
	));

test('a person chooses another record than that of the day', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.press(button('Correct location'));
			yield* session.click(picker('Location'));
			yield* session.press(HtmlLocator.role('option', { name: 'Slate Hall' }));
			expect(session.says()).toBe('Location will become Slate Hall.');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			expect(yield* valuesOf(house)).toMatchObject({ locationId: 'hall', capacity: 12 });
			yield* session.expect(HtmlLocator.role('link', { name: 'Slate Hall' })).toExist();
		})
	));

test('a person keeps an extra of today and leaves out one of that day', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(button('Correct extras'));
			yield* session.expect(box('Ring light')).toHaveAttribute('aria-checked', 'false');
			yield* session.click(box('Ring light'));
			expect(session.says()).toBe('Ring light will stay too.');
			yield* session.click(box('White backdrop'));
			expect(session.says()).toBe('2 extras will differ from that day.');
			yield* session.submit();
			expect((yield* valuesOf(house)).extras).toEqual([LAMP, RING]);
		})
	));

test('a refused value stays, says why, and the next press goes on without it', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4, priceFactor: 1.5 });
			yield* house.change({ kind: 'photo' });
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(box('Kind'));
			yield* session.submit();
			yield* session
				.expect(Locator.inside(line('Capacity'), HtmlLocator.role('alert')))
				.toHaveText('A photo studio holds at most 10 people.');
			yield* session.expect(field('Capacity')).toHaveValue('12');
			yield* session.expect(field('Capacity')).toHaveAttribute('aria-invalid', 'true');
			expect(session.label()).toBe('Bring back 1 value');
			expect(session.says()).toBe(
				'Nothing changed yet. Capacity will stay 4 unless you correct it. Kind will stay Photo studio.'
			);
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 4, priceFactor: 1.5 });
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 4, priceFactor: 1.25 });
		})
	));

test('a refusal about a value that stays stands above the list', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ kind: 'photo', capacity: 8 });
			yield* house.change({ kind: 'meeting', capacity: 40, priceFactor: 1.5 });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.click(box('Capacity'));
			yield* session.submit();
			yield* session
				.expect(within(HtmlLocator.role('alert')))
				.toHaveText(/^Nothing changed yet.*A photo studio holds at most 10 people\.$/s);
			expect(yield* valuesOf(house)).toMatchObject({ kind: 'meeting', priceFactor: 1.5 });
			yield* session.click(box('Capacity'));
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({
				kind: 'photo',
				capacity: 8,
				priceFactor: 1.25
			});
		})
	));

test('a refused value that a person corrects comes along', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4, priceFactor: 1.5, kind: 'photo' });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.click(box('Kind'));
			yield* session.submit();
			yield* session.type(field('Capacity'), '10');
			expect(session.label()).toBe('Bring back 2 values');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 10, priceFactor: 1.25 });
		})
	));

const LOST = [
	['archived', 'Amber Corridor is archived now.'],
	['deleted', 'The earlier one is deleted now.']
] as const;

test.each(LOST)('the value of today stays when the earlier record is %s', (how, told) =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			let { commits } = yield* house.client.ArchiveCorridor({ id: 'corridor' });
			if (how === 'deleted') {
				yield* house.client.CorridorDetails({ id: 'corridor' }, { atLeast: commits });
				({ commits } = yield* house.client.DeleteCorridor({ id: 'corridor' }));
			}
			yield* house.found({ atLeast: commits });
			const session = yield* open(house);
			yield* session.goBack(1);
			expect(session.texts(line('Location')).join()).toMatch(
				new RegExp(`Ember Terrace will stay\\. ${told}$`)
			);
			yield* session.expect(box('Location')).toBeAbsent();
			expect(session.label()).toBe('Bring back 4 values');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 12, locationId: 'terrace' });
		})
	)
);

test('a person reads that a hidden value stays, the same whether it changed or not', () =>
	run(
		Effect.gen(function* () {
			const told = (coins: number) =>
				Effect.scoped(
					Effect.gen(function* () {
						const house = yield* openHouse;
						yield* house.add();
						yield* house.change({ capacity: 4, coins, status: 'closed' });
						const session = yield* open(house, 'reception');
						yield* session.goBack();
						return session.texts(surface).join();
					})
				);
			const [same, other] = [yield* told(40), yield* told(99)];
			expect(same).toContain('Coins per hour and Status will stay as they are today.');
			expect(other).toBe(same);
		})
	));

test('values of two people merge, and a value that both changed asks', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ nearIds: ['corridor'] });
			yield* house.change({
				capacity: 4,
				priceFactor: 1.5,
				nearIds: { added: ['terrace'], removed: ['corridor'] },
				extras: partsChange(FIRST.extras, [LAMP, RING])
			});
			const session = yield* open(house);
			yield* session.goBack();
			const theirs = {
				capacity: 7,
				notes: 'Mind the step.',
				nearIds: { added: ['hall'], removed: [] },
				extras: partsChange([LAMP, RING], [{ ...LAMP, coins: 9 }, RING, STAND])
			};
			yield* house.change(theirs, 'reception');
			yield* session.submit();
			yield* session.expect(line('Capacity')).toHaveText(/Bea Birch changed it to 7/);
			yield* session.expect(line('Notes')).toBeAbsent();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 7, priceFactor: 1.5 });
			yield* session.expect(line('Nearby')).toHaveText(/Bea Birch changed it\./);
			yield* session.click(HtmlLocator.role('button', { name: 'Keep yours for nearby' }));
			yield* session.click(HtmlLocator.role('button', { name: 'Use 7 for capacity' }));
			expect(session.says()).toBe('Capacity will stay 7. Tripod will stay too.');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			const { nearIds, extras, ...record } = yield* valuesOf(house);
			expect(record).toMatchObject({ capacity: 7, priceFactor: 1.25, notes: 'Mind the step.' });
			expect(nearIds?.toSorted()).toEqual(['corridor', 'hall']);
			expect(Object.fromEntries((extras ?? []).map(({ name, coins }) => [name, coins]))).toEqual({
				'Softbox lamp': 9,
				'White backdrop': 3,
				Tripod: 5
			});
		})
	));

test('a list whose records went out and came back is no change', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ nearIds: ['corridor', 'terrace'] });
			yield* house.change({ capacity: 4, nearIds: { added: [], removed: ['corridor'] } });
			yield* house.change({ nearIds: { added: ['corridor'], removed: [] } });
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.expect(line('Capacity')).toExist();
			yield* session.expect(line('Nearby')).toBeAbsent();
			expect(session.label()).toBe('Bring back 1 value');
		})
	));

test('a value that both changed goes back once a person keeps it', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* house.change({ capacity: 7 }, 'reception');
			yield* session.submit();
			yield* session.click(HtmlLocator.role('button', { name: 'Keep 12 for capacity' }));
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 12, priceFactor: 1.25 });
		})
	));

test('a record that somebody archives meanwhile tells the person that nothing was saved', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* house.client.ArchiveStudio({ id: 's' });
			yield* session.submit();
			yield* session.expect(within(HtmlLocator.role('alert'))).toHaveText(/was not saved/);
			yield* session
				.expect(within(HtmlLocator.role('button', { name: /^Bring back/ })))
				.toBeAbsent();
		})
	));

test('a state that is gone by the time of the press says so', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* house.client.ArchiveStudio({ id: 's' });
			yield* session.goBack(1);
			yield* session.expect(surface).toHaveText(/Nobody can bring this state back any more\./);
			yield* session.press(
				within(Locator.and(button('Close'), Locator.text('Close', { exact: true })))
			);
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('the button waits for the values, and a second press opens no second dialog', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* Latch.close(house.line);
			yield* session.click(backAt(1));
			yield* session.expect(backAt(1)).toHaveAttribute('aria-busy', 'true');
			yield* session.click(backAt(0));
			yield* session.expect(surface).toBeAbsent();
			yield* Latch.open(house.line);
			yield* session.answered;
			yield* session.expect(surface).toHaveCount(1);
			yield* session.expect(line('Capacity')).toExist();
			yield* session.expect(backAt(1)).toHaveAttribute('aria-busy', false);
		})
	));

test('the newest entry and the page of an archived record have no button', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			const session = yield* open(house);
			yield* session.expect(back).toBeAbsent();
			yield* house.change({ capacity: 4 });
			yield* house.client.ArchiveStudio({ id: 's' });
			const later = yield* open(house);
			yield* later.expect(back).toBeAbsent();
		})
	));

test('a file that somebody took off comes back', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openHall;
			const about = { type: 'application/pdf', size: 100 };
			const { reply } = yield* client.RequestMachineFile({ id: 'm', field: 'manual', ...about });
			const manual = { key: reply.key, name: 'first.pdf', ...about };
			yield* client.CreateMachine({ id: 'm', name: 'Drill', manual, pictures: [] });
			const { commits } = yield* client.UpdateMachine({
				id: 'm',
				revision: 1,
				changes: { manual: null }
			});
			yield* client.MachineDetails({ id: 'm' }, { atLeast: commits });
			const session = yield* open('/machines/m');
			yield* session.click(back);
			yield* session.answered;
			yield* session.expect(line('Manual')).toHaveText(/first\.pdf$/);
			yield* session.expect(button('Correct manual')).toBeAbsent();
			yield* session.press('Bring back 1 value');
			yield* session.expect(surface).toBeAbsent();
			expect((yield* client.MachineDetails({ id: 'm' }))?.record.manual).toEqual(manual);
		})
	));

test('each line of an address comes back by itself', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			const old = {
				street: 'Mill Lane 4',
				line2: '',
				postalCode: '52062',
				city: 'Aachen',
				country: 'DE'
			};
			yield* house.add({ address: old });
			yield* house.change({ address: { ...old, street: 'Oak Road', city: 'Bonn' } });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.expect(line('Address, city')).toHaveText(/Bonn.*Aachen$/);
			yield* session.click(box('Address, street and number'));
			yield* session.submit();
			expect((yield* valuesOf(house)).address).toEqual({ ...old, street: 'Oak Road' });
		})
	));

test('an address that came later goes again with one press', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({
				address: {
					street: 'Mill Lane 4',
					line2: '',
					postalCode: '52062',
					city: 'Aachen',
					country: 'DE'
				}
			});
			const session = yield* open(house);
			yield* session.goBack();
			expect(session.label()).toBe('Bring back 4 values');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			expect((yield* valuesOf(house)).address).toBeNull();
		})
	));
