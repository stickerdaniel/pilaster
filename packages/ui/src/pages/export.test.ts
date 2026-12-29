import * as Schema from 'effect/Schema';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core/internal';
import { boundIn, cellsOf, fileOf } from '../testing/written.ts';

beforeEach(() => vi.stubEnv('TZ', 'Europe/Berlin'));
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

const { text } = Admin.Languages({ en: 'English', de: 'German' });
const field = await boundIn({
	name: Schema.String,
	note: Schema.String.annotate({ admin: { kind: 'longText' } }),
	website: Admin.Url(),
	about: Schema.String.annotate({ admin: { kind: 'markdown' } }),
	title: text(Schema.String),
	weight: Schema.NullOr(Schema.Number),
	price: Admin.Money('EUR'),
	lasts: Schema.Int.annotate({ admin: { kind: 'duration', unit: 'minutes' } }),
	addedOn: Schema.String.annotate({ admin: { kind: 'date' } }),
	soldAt: Schema.NullOr(Schema.Int).annotate({ admin: { kind: 'dateTime' } }),
	seenAt: Schema.Int.annotate({ admin: { kind: 'dateTime', as: 'ago' } }),
	opensAt: Schema.String.annotate({ admin: { kind: 'time' } }),
	depot: Schema.NullOr(Admin.Address()),
	labels: Admin.Entries({ most: 5 })
});

const written = (id: string, value: unknown, hasComma = false) =>
	fileOf([field(id)], [{ record: { id: 'a', [id]: value } }], { hasComma })
		.split('\r\n')
		.slice(1)
		.join('\r\n')
		.replace(/\r\n$/, '');

describe('a text of a stranger', () => {
	test.each(['=1+2', '-5', '@cmd', '+1+1', '+49 30 =1+1', '＝1+2', '\tx', "'=1+2"])(
		'%j cannot run as a formula, in no kind of field',
		(typed) => {
			for (const id of ['name', 'note', 'website', 'about'])
				expect(written(id, typed)).toBe(`"'${typed}"`);
			expect(written('title', { en: typed, de: '' })).toBe(`"'${typed}"`);
		}
	);

	test.each(['+49 241 80', '+49 (0)30 1234567', "it's", ''])(
		'%j stays as it was typed',
		(typed) => {
			for (const id of ['name', 'note', 'website', 'about'])
				expect(written(id, typed)).toBe(`"${typed}"`);
		}
	);

	test('keeps its quotes, commas, semicolons and line breaks in one cell', () => {
		const typed = 'Tube 6", steel; long\r\nand =1+1';
		for (const sign of [',', ';'])
			expect(
				cellsOf(
					fileOf([field('name'), field('note')], [{ record: { name: typed, note: 'n' } }], {
						hasComma: sign === ';'
					}),
					sign
				)[1]
			).toEqual([typed, 'n']);
	});

	test('in the title of a column cannot run either', async () => {
		const own = await boundIn({ sum: Schema.String.annotate({ title: '=1+1' }) });
		expect(cellsOf(fileOf([own('sum')], []))).toEqual([["'=1+1"]]);
	});
});

describe('a value stands in the file as a spreadsheet reads it', () => {
	test.each([
		['weight', -5, '-5', '-5'],
		['weight', 1250.5, '1250.5', '1250,5'],
		['weight', 1234567, '1234567', '1234567'],
		['weight', 1e21, '1000000000000000000000', '1000000000000000000000'],
		['weight', 0.0000001, '0.0000001', '0,0000001'],
		['weight', null, '', ''],
		['price', -5, '-5', '-5'],
		['price', 1250.5, '1250.5', '1250,5'],
		['lasts', 90, '90', '90'],
		['addedOn', '2026-12-27', '2026-12-27', '2026-12-27'],
		['opensAt', '14:02', '14:02', '14:02'],
		['soldAt', Date.UTC(2026, 11, 27, 13, 2, 59), '2026-12-27 14:02', '2026-12-27 14:02'],
		['seenAt', Date.UTC(2026, 11, 27, 13, 2), '2026-12-27 14:02', '2026-12-27 14:02'],
		['soldAt', null, '', ''],
		['about', '# Warm\n\n- *one*', '# Warm\n\n- *one*', '# Warm\n\n- *one*'],
		[
			'labels',
			[
				{ key: 'Wi-Fi', value: 'Guest' },
				{ key: 'Lift', value: 'Up' }
			],
			'Wi-Fi: Guest, Lift: Up',
			'Wi-Fi: Guest, Lift: Up'
		]
	])('%s %j is %j, and %j where the browser writes a comma', (id, value, point, comma) => {
		expect(written(id, value)).toBe(`"${point}"`);
		expect(written(id, value, true)).toBe(`"${comma}"`);
	});

	test('a cell that is closed on one record is empty', () => {
		const rows = [{ record: { id: 'a', name: 'Mug' } }];
		expect(cellsOf(fileOf(['name', 'price', 'soldAt', 'depot'].map(field), rows))[1]).toEqual([
			'Mug',
			...Array(7).fill('')
		]);
	});

	test('an address is five columns in the order of the page', () => {
		const depot = {
			street: 'Pier 3',
			extra: '',
			postalCode: '01067',
			city: 'Dresden',
			country: 'DE'
		};
		const file = () => cellsOf(fileOf([field('depot')], [{ record: { depot } }]));
		vi.stubGlobal('document', { documentElement: { lang: 'de' } });
		expect(file()).toEqual([
			[
				'Depot, Street and number',
				'Depot, Second line',
				'Depot, Postal code',
				'Depot, City',
				'Depot, Country'
			],
			['Pier 3', '', '01067', 'Dresden', 'Deutschland']
		]);
		vi.stubGlobal('document', { documentElement: { lang: 'en-US' } });
		expect(file()[1]).toEqual(['Pier 3', '', 'Dresden', '01067', 'Germany']);
	});
});

const rows = [
	{ record: { id: 'b', name: 'Two' }, place: 2 },
	{ record: { id: 'c', name: 'None' }, place: null },
	{ record: { id: 'a', name: 'Two too' }, place: 2 },
	{ record: { id: 'd', name: 'One' }, place: 1 }
];
const namesIn = (descending: boolean) =>
	cellsOf(fileOf([field('name')], rows, { descending }))
		.slice(1)
		.flat();

test('the lines follow the value of the sort, with an empty one last and the ID between equals', () => {
	expect(namesIn(false)).toEqual(['One', 'Two too', 'Two', 'None']);
	expect(namesIn(true)).toEqual(['Two', 'Two too', 'One', 'None']);
});

test('the file begins with the mark for UTF-8 and has the shown columns alone', () => {
	const file = fileOf([field('weight'), field('name')], rows.slice(0, 1));
	expect(file).toBe('\uFEFF"Weight","Name"\r\n"","Two"\r\n');
	expect(fileOf([field('weight'), field('name')], [], { hasComma: true })).toBe(
		'\uFEFF"Weight";"Name"\r\n'
	);
});

test('a caller that asks for the ID gets it in front, once', () => {
	const asked = { asksForId: true };
	for (const columns of [['name'], ['name', 'id']])
		expect(cellsOf(fileOf(columns.map(field), rows.slice(0, 2), asked))).toEqual([
			['ID', 'Name'],
			['b', 'Two'],
			['c', 'None']
		]);
	expect(cellsOf(fileOf([field('name')], rows.slice(0, 1)))).toEqual([['Name'], ['Two']]);
});
