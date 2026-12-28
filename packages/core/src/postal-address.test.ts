import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const HOME = {
	street: 'Hafenstraße 12',
	line2: '',
	postalCode: '20457',
	city: 'Hamburg',
	country: 'DE'
};
const BLANK = { street: '', line2: '', postalCode: '', city: '', country: '' };

const Depot = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	address: Admin.Address().annotate({ title: 'Delivery address' }),
	billing: Schema.NullOr(Admin.Address()).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)))
});
const { address, billing } = Depot.fields;

const Move = Admin.Action('Move', {
	command: command('MoveDepot', {
		depotId: Schema.String,
		changes: Schema.Struct(Admin.changesOf({ address, billing }))
	}),
	right: MayEnter,
	on: Depot,
	title: 'Move depot',
	given: { depotId: 'id' }
});

const panelWith = (options: object) => () =>
	Admin.Panel('Depots', {
		serves: { commands: [] },
		resources: [
			Admin.Resource('Depots', {
				schema: Depot,
				right: MayEnter,
				reads,
				title: 'name',
				...options
			} as never)
		]
	});

test('an address has five lines, and each names itself to the browser', () => {
	const inputs = Admin.inputsOf(Move, Depot).flatMap(({ texts }) => texts);
	expect(
		inputs.map(({ id, title, within, optional, autofill }) => [
			id,
			within?.title,
			title,
			optional,
			autofill
		])
	).toEqual(
		[
			['address', 'Delivery address'],
			['billing', 'Billing']
		].flatMap(([id, group]) => [
			[`${id}.street`, group, 'Street and number', false, `section-${id} address-line1`],
			[`${id}.line2`, group, 'Second line', true, `section-${id} address-line2`],
			[`${id}.postalCode`, group, 'Postal code', true, `section-${id} postal-code`],
			[`${id}.city`, group, 'City', false, `section-${id} address-level2`],
			[`${id}.country`, group, 'Country', false, `section-${id} country`]
		])
	);
});

test('a change of one line is sent alone, and a refusal names its input', () => {
	const send = (typed: object) =>
		Admin.inputOf(Move, {
			record: { id: '1', name: 'North', address: HOME, billing: null },
			typed,
			newId: 'n1'
		});
	expect(Result.getOrThrow(send({ address: { city: 'Bremen' } }))).toEqual({
		depotId: '1',
		changes: { address: { city: 'Bremen' } }
	});
	const refused = send({ address: { city: 'Bremen', country: 'Germany' } });
	expect(
		Result.isFailure(refused) &&
			Admin.refusedInputs(Move, refused.failure).map(({ input }) => input)
	).toEqual(['address.country']);
});

test('a missing line is told at its place, and an address that stays as it was stops nobody', () => {
	const checks = Admin.checksOf(Depot);
	const told = (record: object, stored: object | null = null) =>
		Admin.unfitIn(
			checks,
			{ id: '1', name: 'North', ...record },
			stored && { id: '1', ...stored }
		).map(({ at, text }) => [at, text]);
	const holey = { ...HOME, street: ' ', city: '', country: '', postalCode: '' };
	expect(told({ address: HOME, billing: null })).toEqual([]);
	expect(told({ address: holey, billing: null })).toEqual([
		[['address.street'], 'Enter a street and number.'],
		[['address.city'], 'Enter a city.'],
		[['address.country'], 'Choose a country.']
	]);
	expect(told({ address: holey, billing: null }, { address: holey, billing: null })).toEqual([]);
});

test('an address that may be missing goes when its last line goes, and comes with its first', () => {
	const merged = (stored: object | null, change: object | null) =>
		Admin.mergedInto(Depot.fields, { billing: stored }, { billing: change })['billing'];
	expect(merged(null, { city: 'Bremen' })).toEqual({ ...BLANK, city: 'Bremen' });
	expect(merged(HOME, { ...BLANK })).toBeNull();
	expect(merged(HOME, null)).toBeNull();
	const differences = Admin.differencesIn(Depot.fields, { billing: null }, { billing: HOME });
	expect(differences.map(({ path, before, after }) => [path, before, after])).toEqual([
		['billing.street', '', 'Hafenstraße 12'],
		['billing.postalCode', '', '20457'],
		['billing.city', '', 'Hamburg'],
		['billing.country', '', 'DE']
	]);
});

test('an address is no title and no sort, and it is found by every line but the country', () => {
	const mistake =
		'Depots names or sorts its records by address, and this field holds several texts. Use another field for the title and the sorts';
	expect(panelWith({ title: 'address' })).toThrow(mistake);
	expect(panelWith({ sorts: ['address'] })).toThrow(mistake);
	expect(panelWith({ search: ['address'], list: ['name', 'address'] })).not.toThrow();
	expect(Admin.searchedPathsOf('address', address)).toEqual([
		'address.street',
		'address.line2',
		'address.postalCode',
		'address.city'
	]);
});

test('a command that takes a whole address stops the admin at the start', () => {
	const Rebuild = () =>
		Admin.Action('Rebuild', {
			command: command('RebuildDepot', { depotId: Schema.String, address }),
			right: MayEnter,
			on: Depot,
			title: 'Rebuild',
			given: { depotId: 'id' }
		});
	expect(Rebuild).toThrow(
		'RebuildDepot takes address with every line at once, so a change of one line would overwrite the others. Make its inputs with Admin.changesOf'
	);
});
