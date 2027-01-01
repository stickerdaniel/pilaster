import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { entriesChange } from '#repo/core/internal';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { alert, within } from '../testing/forms.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const [kitchen] = set.locations;
const DETAILS = kitchen?.details ?? [];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const inGroup = (group: string, name: string) =>
	Locator.inside(HtmlLocator.role('group', { name: group }), HtmlLocator.label(name));
const line = (name: string) => within(inGroup('Delivery address (optional)', name));
const key = (row: number) => within(inGroup(`Line ${row}`, 'Key'));
const value = (row: number) => within(inGroup(`Line ${row}`, 'Value'));
const add = button('Add a line to details');
const ENTRY = { key: 'Wi-Fi', value: 'Northwharf Guest' };

const openForm = (path: string) =>
	Effect.gen(function* () {
		const { url, client } = yield* startDemo(few);
		const session = yield* visit(url, { url: path });
		yield* session.answered;
		return {
			client,
			session,
			press: (name: string) => Effect.andThen(session.click(button(name)), session.answered),
			alerts: () => session.root.all(alert).map(Locator.textOf),
			stored: Effect.map(client.LocationDetails({ id: '1' }), (found) => found?.record)
		};
	});

test('each line of an address names itself to the browser, in the order of the country', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* openForm('/locations/1/edit');
			const group = HtmlLocator.role('group', { name: 'Delivery address (optional)' });
			const named = session.root.all(Locator.inside(group, Locator.attr('autocomplete')));
			expect(named.map((node) => 'attrs' in node && node.attrs?.['autocomplete'])).toEqual([
				'section-address address-line1',
				'section-address address-line2',
				'section-address address-level2',
				'section-address postal-code',
				'section-address country'
			]);
		})
	));

test('a person changes one line, and what somebody else wrote into another stays', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, stored } = yield* openForm('/locations/1/edit');
			yield* session.type(line('Street and number'), 'Pier Road 5');
			yield* session.type(value(1), 'Quay');
			yield* client.UpdateLocation({
				id: '1',
				revision: 1,
				changes: {
					address: { city: 'Leeds' },
					details: entriesChange(DETAILS, [...DETAILS.slice(0, 2), { key: 'Desk', value: '12' }])
				}
			});
			yield* press('Save');
			yield* session.expect(surface).toBeAbsent();
			expect(yield* stored).toMatchObject({
				address: { ...kitchen?.address, street: 'Pier Road 5', city: 'Leeds' },
				details: [
					{ key: 'Wi-Fi', value: 'Quay' },
					{ key: 'Lift', value: 'Up to 630 kg' },
					{ key: 'Desk', value: '12' }
				]
			});
		})
	));

test('a key that two people changed is told at its row, and one click takes the other value', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, alerts, stored } = yield* openForm('/locations/1/edit');
			yield* session.type(value(1), 'Quay');
			yield* session.type(value(2), 'Up to 400 kg');
			yield* session.type(line('City'), 'Leeds');
			yield* client.UpdateLocation({
				id: '1',
				revision: 1,
				changes: {
					address: { city: 'York' },
					details: entriesChange(DETAILS, [
						{ key: 'Wi-Fi', value: 'Harbour' },
						{ key: 'Lift', value: 'Out of order' },
						...DETAILS.slice(2),
						{ key: 'Desk', value: '12' }
					])
				}
			});
			yield* press('Save');
			expect(alerts()).toEqual([
				expect.stringMatching(/changed it to York while you typed\.$/),
				expect.stringMatching(/changed it to Harbour while you typed\.$/),
				expect.stringMatching(/changed it to Out of order while you typed\.$/)
			]);
			yield* session.expect(value(1)).toHaveValue('Quay');
			yield* session.expect(value(4)).toHaveValue('12');
			yield* session.expect(value(1)).toHaveAttribute('aria-invalid', false);
			yield* press('Keep Up to 400 kg for Lift');
			expect(alerts()).toEqual([
				expect.stringMatching(/changed it to York/),
				expect.stringMatching(/changed it to Harbour/)
			]);
			yield* session.click(button('Use Harbour for Wi-Fi'));
			yield* session.expect(value(1)).toHaveValue('Harbour');
			yield* session.click(button('Use York for delivery address, city'));
			yield* session.expect(line('City')).toHaveValue('York');
			expect(alerts()).toEqual([]);
			yield* session.expect(value(2)).toHaveValue('Up to 400 kg');
			yield* press('Save');
			expect(yield* stored).toMatchObject({
				address: { city: 'York' },
				details: [
					{ key: 'Wi-Fi', value: 'Harbour' },
					{ key: 'Lift', value: 'Up to 400 kg' },
					DETAILS[2],
					{ key: 'Desk', value: '12' }
				]
			});
		})
	));

test('a key that somebody removed comes back only when the person keeps it', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, alerts, stored } = yield* openForm('/locations/1/edit');
			yield* session.type(value(1), 'Quay');
			yield* client.UpdateLocation({
				id: '1',
				revision: 1,
				changes: { details: entriesChange(DETAILS, DETAILS.slice(1)) }
			});
			yield* press('Save');
			expect(alerts()).toEqual([expect.stringMatching(/removed it while you typed\.$/)]);
			yield* session.click(button('Remove it for Wi-Fi'));
			yield* session.expect(key(1)).toHaveValue('Lift');
			yield* session.click(button('Cancel'));
			expect((yield* stored)?.details).toEqual(DETAILS.slice(1));
		})
	));

test('a key twice, a missing key and a missing value are told at their rows', () =>
	run(
		Effect.gen(function* () {
			const { session, press, alerts } = yield* openForm('/locations/1/edit');
			yield* session.type(key(2), 'Wi-Fi ');
			yield* session.type(value(3), '');
			yield* session.click(add);
			yield* session.type(value(4), 'Alone');
			yield* session.click(add);
			yield* press('Save');
			expect(alerts()).toEqual([
				'Line 1 has the key Wi-Fi already.',
				'Enter a value.',
				'Enter a key.'
			]);
			yield* session.expect(key(1)).toHaveAttribute('aria-invalid', false);
			yield* session.expect(key(2)).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(value(3)).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(key(4)).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(key(5)).toHaveAttribute('aria-invalid', false);
		})
	));

test('a new location takes an address with every needed line or none at all', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, alerts } = yield* openForm('/locations/new');
			yield* session.type(within(HtmlLocator.label('Name')), 'Quiet corner');
			yield* session.type(line('Postal code (optional)'), '20457');
			yield* press('Create location');
			expect(alerts()).toEqual([
				'Enter a street and number.',
				'Enter a city.',
				'Choose a country.'
			]);
			yield* session.type(line('Postal code (optional)'), '');
			yield* session.click(add);
			yield* session.type(key(1), ' Wi-Fi ');
			yield* session.type(value(1), ENTRY.value);
			yield* session.click(add);
			yield* press('Create location');
			yield* session.expect(surface).toBeAbsent();
			const { entries } = yield* client.LocationPage({
				search: 'Quiet corner',
				filters: {},
				sort: { by: 'name', descending: false },
				take: 25,
				after: null
			});
			expect(entries.map(({ record }) => record)).toMatchObject([
				{ address: null, details: [ENTRY] }
			]);
		})
	));

test('a location without an address saves a new name', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, stored } = yield* openForm('/locations/1/edit');
			const { commits } = yield* client.UpdateLocation({
				id: '1',
				revision: 1,
				changes: { address: null }
			});
			yield* client.LocationDetails({ id: '1' }, { atLeast: commits });
			yield* session.follow('/locations');
			yield* session.follow('/locations/1/edit');
			yield* session.answered;
			yield* session.expect(line('City')).toHaveValue('');
			yield* session.type(within(HtmlLocator.label('Name')), 'Quiet corner');
			yield* press('Save');
			yield* session.expect(surface).toBeAbsent();
			expect(yield* stored).toMatchObject({ name: 'Quiet corner', address: null });
		})
	));

test('the page shows the address and the entries, and its history names each', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press } = yield* openForm('/locations/1/edit');
			yield* session.type(line('City'), 'Leeds');
			yield* session.type(value(1), 'Quay');
			yield* session.click(button('Remove Lift'));
			yield* press('Save');
			yield* session.follow('/locations/1');
			yield* session.answered;
			for (const text of [
				'Delivery address, City London →changed to Leeds',
				'Details, Wi-Fi Northwharf Guest →changed to Quay',
				'Details, Lift Up to 630 kg →changed to -'
			])
				yield* session.expect(Locator.text(text)).toExist();
			const address = Locator.inside(Locator.tag('address'), Locator.tag('div'));
			expect(session.root.all(address).map(Locator.textOf)).toEqual([
				'Pier Road 4',
				'Gate B',
				'Leeds E16 2QU',
				'United Kingdom'
			]);
			expect((yield* client.LocationDetails({ id: '1' }))?.record.details).toHaveLength(2);
		})
	));

test('a full list offers no further line until one goes', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* openForm('/locations');
			const many = Array.from({ length: 20 }, (_, index) => ({ key: `k${index}`, value: 'x' }));
			const { commits } = yield* client.UpdateLocation({
				id: '1',
				revision: 1,
				changes: { details: entriesChange(DETAILS, many) }
			});
			yield* client.LocationDetails({ id: '1' }, { atLeast: commits });
			yield* session.follow('/locations/1/edit');
			yield* session.answered;
			yield* session.expect(add).toBeAbsent();
			yield* session.expect(Locator.text('This list holds at most 20 entries.')).toExist();
			yield* session.click(button('Remove k3'));
			yield* session.expect(add).toExist();
		})
	));
