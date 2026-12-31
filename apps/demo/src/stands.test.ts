import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { surface } from './testing/app.ts';
import { GUEST } from './testing/board.ts';
import { alert, input, openForms, within } from './testing/forms.ts';

const stand = {
	id: 'one',
	name: { en: 'Harbour stand', de: '', fr: '' },
	slug: 'harbour-stand',
	page: 'https://stands.example/harbour',
	contact: 'ada@stands.example',
	country: 'JP',
	fee: 1200,
	layout: { en: '{ "tables": 2 }', de: '', fr: '' }
};

const stored = Effect.gen(function* () {
	const forms = yield* openForms;
	const { client } = forms;
	const { commits: atLeast } = yield* client.CreateStand(stand);
	yield* client.StandDetails({ id: 'one' }, { atLeast });
	const record = Effect.map(client.StandDetails({ id: 'one' }), (found) => found?.record);
	return { ...forms, record };
});

const country = within(HtmlLocator.role('combobox', { name: 'Country' }));
const readOnly = (label: string) => Locator.and(input(label), Locator.attr('readonly', ''));

test('a new record asks for each needed value, and for the slug that its name does not give', () =>
	Effect.gen(function* () {
		const { client, visit } = yield* openForms;
		const session = yield* visit('/stands/new');
		yield* session.type(input('Name (English, optional)'), '港');
		yield* session.submit('Create stand');
		expect(session.root.all(alert).map(Locator.textOf)).toEqual([
			'Enter a slug.',
			'Enter a contact.',
			'Choose a country.',
			'Enter a fee.'
		]);
		yield* session.type(input('Name (German, optional)'), 'Größter Stand');
		yield* session.expect(input('Slug')).toHaveValue('');
		yield* session.type(input('Name (English, optional)'), '');
		yield* session.expect(input('Slug')).toHaveValue('grosster-stand');
		yield* session.type(input('Contact'), 'ada@stands.example');
		yield* session.type(input('Fee'), '1,200');
		yield* session.pick('Country', 'Japan');
		yield* session.submit('Create stand');
		yield* session.expect(surface).toBeAbsent();
		const { entries } = yield* client.StandPage({
			search: '',
			filters: {},
			sort: { by: 'name', descending: false },
			take: 25,
			after: null
		});
		expect(entries.map(({ record }) => record)).toMatchObject([
			{ slug: 'grosster-stand', country: 'JP', fee: 1200, page: null }
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action takes each kind, and refuses what does not fit', () =>
	Effect.gen(function* () {
		const { record, visit } = yield* stored;
		const session = yield* visit('/stands/one');
		yield* session.pressButton('Move');
		yield* session.expect(readOnly('Slug')).toHaveValue('harbour-stand');
		yield* session.expect(country).toHaveText('Japan');
		yield* session.type(input('Page (optional)'), 'javascript:alert(1)');
		yield* session.type(input('Contact'), 'ada');
		yield* session.type(input('Fee'), '12.5');
		yield* session.submit('Move stand');
		expect(session.root.all(alert).map(Locator.textOf)).toEqual([
			'Enter an address that starts with https:// or http://.',
			'Enter an email address, such as name@example.com.',
			'Enter a number without decimals.'
		]);
		yield* session.type(input('Page (optional)'), '');
		yield* session.type(input('Contact'), 'bob@stands.example');
		yield* session.type(input('Fee'), '¥1,500');
		yield* session.pick('Country', 'Germany');
		yield* session.type(input('Layout (German, json, optional)'), '{\n}');
		yield* session.submit('Move stand');
		yield* session.expect(surface).toBeAbsent();
		expect(yield* record).toMatchObject({
			slug: 'harbour-stand',
			page: null,
			contact: 'bob@stands.example',
			country: 'DE',
			fee: 1500,
			layout: { en: '{ "tables": 2 }', de: '{\n}' }
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('a guest moves a stand without its fee, and reads the contact', () =>
	Effect.gen(function* () {
		const { record, visit } = yield* stored;
		const session = yield* visit('/stands/one', GUEST);
		yield* session.pressButton('Move');
		yield* session.expect(readOnly('Contact')).toHaveValue('ada@stands.example');
		yield* session.expect(input('Fee')).toBeAbsent();
		yield* session.pick('Country', 'Germany');
		yield* session.submit('Move stand');
		yield* session.expect(surface).toBeAbsent();
		expect(yield* record).toMatchObject({ country: 'DE', fee: 1200 });
	}).pipe(Effect.scoped, Effect.runPromise));
