import * as Schema from 'effect/Schema';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core/internal';
import { fieldTypes, type FieldType } from '#repo/fields';
import { matched, targetsOf, type Way } from './columns.ts';
import { columnIn, type Reading } from './values.ts';

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const refers = Schema.String.annotate({ admin: { relation: () => Named } });
const { text } = Admin.Languages({ en: 'English', de: 'German' });
const Size = Schema.Struct({ id: Schema.String, name: Schema.String });

const FIELDS = {
	name: Schema.String,
	note: Schema.String.annotate({ admin: { kind: 'longText' } }),
	setup: Admin.Code({ language: 'json' }),
	id: Schema.String.annotate({ admin: { as: 'id' } }),
	website: Admin.Url(),
	contact: Admin.Email(),
	slug: Admin.Slug({ from: 'name' }),
	weight: Schema.Number.check(Admin.isDecimal(2)),
	stock: Schema.NullOr(Schema.Int),
	price: Admin.Money('EUR'),
	fee: Admin.Money('USD'),
	lasts: Schema.Int.annotate({ admin: { kind: 'duration', unit: 'minutes' } }),
	plays: Schema.Int.annotate({ admin: { kind: 'duration', unit: 'seconds' } }),
	isNew: Schema.Boolean,
	archived: Schema.Boolean.annotate({ admin: { as: 'archived' } }),
	status: Admin.Choice({ new: 'Open', open: 'In progress', closed: 'Closed' }),
	badge: Schema.Literals(['onSale', 'soldOut']).annotate({ admin: { as: 'badge' } }),
	soldIn: Admin.Choices({ store: 'Store', web: 'Web shop', fair: 'Fair' }),
	colours: Admin.Choices({ red: 'Red', green: 'green', both: 'Red, green', blue: 'Blue, dark' }),
	tags: Admin.Tags({ most: 5 }),
	addedOn: Schema.String.annotate({ admin: { kind: 'date' } }),
	soldAt: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	seenAt: Schema.Int.annotate({ admin: { kind: 'dateTime', as: 'ago' } }),
	opensAt: Schema.String.annotate({ admin: { kind: 'time' } }),
	country: Admin.Country(),
	supplierId: refers,
	ownerId: Schema.String.annotate({ admin: { relation: () => Named, as: 'person' } }),
	title: text(Schema.String),
	about: Schema.String.annotate({ admin: { kind: 'markdown' } }),
	oldText: Admin.Markup(),
	manual: Admin.Attachment({ most: '5 MB' }),
	sizes: Admin.Parts(Size, { title: 'name' }),
	depot: Admin.Address(),
	labels: Admin.Entries({ most: 5 }),
	tagIds: Schema.Array(refers),
	rating: Schema.Int.annotate({ admin: { kind: 'stars' } })
};

const stars: FieldType<number> = { ...fieldTypes.number, text: ({ value }) => `${value} of 5` };
const types = { ...fieldTypes, stars };

const targets = targetsOf(
	Object.entries(FIELDS).map(([id, schema]) => Admin.fieldOf(id, schema as Schema.Constraint))
);

const columnOf = (head: string, cells: readonly string[], way?: Way, own = types) => {
	const [target] = matched([head], targets);
	if (!target) throw new Error(`No field is called ${head}`);
	return columnIn(own, target, cells, way);
};

const plain = (reading: Reading) => {
	if (reading._tag === 'Value') return reading.value;
	return reading._tag === 'Named' ? { name: reading.name } : reading._tag;
};

const read = (head: string, cells: readonly string[], way?: Way) => {
	const column = columnOf(head, cells, way);
	return column._tag === 'Decided' ? cells.map((cell) => plain(column.read(cell))) : column._tag;
};

const reasonOf = (head: string, cell: string, cells = [cell]) => {
	const column = columnOf(head, cells);
	const reading = column._tag === 'Decided' ? column.read(cell) : undefined;
	return reading?._tag === 'Unread' ? reading.reason : reading;
};

const speak = (lang: string) => vi.stubGlobal('document', { documentElement: { lang } });

beforeEach(() => {
	vi.stubEnv('TZ', 'Europe/Berlin');
	vi.stubGlobal('navigator', { languages: [] });
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

const AT = Date.UTC(2026, 11, 27, 13, 2);

const SAME = [
	['name', ["'=1+1", '+49 241 80', "it's", ' spaced '], ['=1+1', '+49 241 80', "it's", ' spaced ']],
	['note', ['two\nlines, "quoted"'], ['two\nlines, "quoted"']],
	['setup', ['{\n\t"a": 1 }\n'], ['{\n\t"a": 1 }\n']],
	['id', ['r-17'], ['r-17']],
	['website', ['https://example.com/a?b=1'], ['https://example.com/a?b=1']],
	['contact', ['ada@example.com'], ['ada@example.com']],
	['slug', ['spare-parts'], ['spare-parts']],
	['isNew', ['Yes', 'No'], [true, false]],
	['archived', ['Archived', 'Active'], [true, false]],
	['status', ['Open', 'In progress'], ['new', 'open']],
	['badge', ['On sale', 'Sold out'], ['onSale', 'soldOut']],
	['soldIn', ['Store, Fair', 'Web shop'], [['store', 'fair'], ['web']]],
	['colours', ['green, Blue, dark'], [['green', 'blue']]],
	['tags', ['Slow', 'Harbour'], [['Slow'], ['Harbour']]],
	['addedOn', ['2026-12-27', '2026-02-01'], ['2026-12-27', '2026-02-01']],
	['soldAt', ['2026-12-27 14:02'], [AT]],
	['seenAt', ['2026-12-27 14:02'], [AT]],
	['opensAt', ['14:02', '09:30'], ['14:02', '09:30']],
	['supplierId', ['Acme, Inc.'], [{ name: 'Acme, Inc.' }]],
	['ownerId', ['Ada'], [{ name: 'Ada' }]],
	['title', ['Chair'], ['Chair']]
] as const;

const EXPORTS = {
	en: [
		...SAME,
		['weight', ['1234.5', '-5', '0.25'], [1234.5, -5, 0.25]],
		['stock', ['1234567', '0', ''], [1234567, 0, 'Empty']],
		['price', ['1250.5', '-5'], [1250.5, -5]],
		['lasts', ['90', '1530'], [90, 1530]],
		['country', ['Germany', 'Côte d’Ivoire'], ['DE', 'CI']]
	],
	de: [
		...SAME,
		['weight', ['1234,5', '-5', '0,25'], [1234.5, -5, 0.25]],
		['stock', ['1234567', '0', ''], [1234567, 0, 'Empty']],
		['price', ['1250,5', '-5'], [1250.5, -5]],
		['lasts', ['90', '1530'], [90, 1530]],
		['country', ['Deutschland', 'Germany', 'Österreich'], ['DE', 'DE', 'AT']]
	]
} as const;

test.each(
	Object.entries(EXPORTS).flatMap(([lang, columns]) =>
		columns.map(([head, cells, values]) => [head, lang, cells, values] as const)
	)
)('%s reads what an export in %s writes for it: %j', (head, lang, cells, values) => {
	speak(lang);
	expect(read(head, cells)).toEqual(values);
});

test.each([
	['about', 'About is a formatted text, and an export writes its words alone.'],
	['oldText', 'Old text is a formatted text, and an export writes its words alone.'],
	['sizes', 'Sizes is a list of parts, and one cell cannot hold them.'],
	['depot', 'Depot has several lines, and an export writes them as one text.'],
	['labels', 'Labels is a list of keys and values, and one cell cannot hold them.'],
	['manual', 'Manual is a file, and an export writes its name alone.'],
	['tagIds', 'Tags refers to several records, and a comma can stand in the name of one.'],
	['rating', 'Rating has the kind stars, which no cell can be read as.']
])('%s stays out of the import, with a sentence that names it', (head, why) => {
	expect(columnOf(head, ['any'])).toEqual({
		_tag: 'LeftOut',
		reason: `${why} The import leaves it out.`
	});
});

test('a kind of the project is read by its own read', () => {
	const readsOf = (text: string) => Number(/^([0-5]) of 5$/.exec(text)?.[1] ?? NaN);
	const own = {
		...types,
		stars: { ...stars, read: (cell: string) => readsOf(cell) || undefined }
	};
	const column = columnOf('rating', ['4 of 5'], undefined, own);
	if (column._tag !== 'Decided') throw new Error(column._tag);
	expect(column.read('4 of 5')).toEqual({ _tag: 'Value', value: 4 });
	expect(column.read(' ')).toEqual({ _tag: 'Empty' });
	expect(column.read('many')).toEqual({ _tag: 'Unread', reason: 'Enter a valid rating.' });
});

test.each([
	[
		['12', '1.234', '1.234,50'],
		[12, 1234, 1234.5]
	],
	[
		['1.234', '1,5'],
		[1234, 1.5]
	],
	[
		['1.234', '0.125'],
		[1.234, 0.125]
	],
	[
		['1.234', '1.234.567'],
		[1234, 1234567]
	],
	[
		['1,234', '1,234,567.5'],
		[1234, 1234567.5]
	],
	[
		['1.234', '1234.567'],
		[1.234, 1234.567]
	],
	[
		["1'234.50", '1 234,5', '1 234', '1\u202f234'],
		[1234.5, 1234.5, 1234, 1234]
	],
	[
		['12,5 €', '€ 7', '-€3', '-3,00 EUR', '(4,50)', '−1'],
		[12.5, 7, -3, -3, -4.5, -1]
	],
	[
		['.5', ',25', '$.75', '+3', 'kr.50'],
		[0.5, 0.25, 0.75, 3, 'Unread']
	],
	[['1.23,4', 'abc', '1,2,3', '1 2', '12 kg', '5-5', '--5'], Array(7).fill('Unread')]
])('the numbers of the column %j', (cells, values) => {
	expect(read('weight', cells)).toEqual(values);
});

test('a price in each notation is the same amount in its column', () => {
	for (const head of ['weight', 'price']) {
		expect(read(head, ['1.234,50 €'])).toEqual([1234.5]);
		expect(read(head, ['€ 1,234.50'])).toEqual([1234.5]);
	}
});

test.each([
	['weight', ['12', '1.234', '5.678'], '1.234', [1.234, 1234]],
	['weight', ['1,234'], '1,234', [1234, 1.234]],
	['price', ['1.234 €'], '1.234 €', [1.234, 1234]],
	['weight', ['1,5', '2.50', '1.234'], '1.234', [1.234, 1234]],
	['addedOn', ['01/02/2026'], '01/02/2026', ['2026-02-01', '2026-01-02']],
	['addedOn', ['1-2-2026', '05/05/2026'], '1-2-2026', ['2026-02-01', '2026-01-02']],
	[
		'addedOn',
		['31/12/2026', '12/31/2026', '01/02/2026'],
		'01/02/2026',
		['2026-02-01', '2026-01-02']
	],
	['addedOn', ['01.02.2026', '12/31/2026'], '01.02.2026', ['2026-02-01', '2026-01-02']],
	['tags', ['Slow', 'Slow, Harbour'], 'Slow, Harbour', [['Slow', 'Harbour'], ['Slow, Harbour']]]
])('the column %s with %j decides nothing', (head, cells, cell, values) => {
	const column = columnOf(head, cells);
	expect(column).toMatchObject({ _tag: 'Undecided', cell });
	if (column._tag !== 'Undecided') return;
	expect(column.readings.map(({ reading }) => plain(reading))).toEqual(values);
	for (const [index, { way }] of column.readings.entries())
		expect(read(head, [cell], way)).toEqual([values[index]]);
});

test('a cell that the column has not seen is not guessed', () => {
	const column = columnOf('weight', ['12']);
	if (column._tag !== 'Decided') throw new Error(column._tag);
	expect(column.read('1.234')._tag).toBe('Unread');
});

test('a cell with one reading keeps it in a column that a person has decided', () => {
	expect(read('weight', ['1.234', '2.50', '1,5'], 'comma')).toEqual([1234, 2.5, 1.5]);
});

test.each([
	['addedOn', ['01/02/2026', '31/12/2026'], ['2026-02-01', '2026-12-31']],
	['addedOn', ['01/02/2026', '12/31/26'], ['2026-01-02', '2026-12-31']],
	['addedOn', ['01.02.2026', '29. 2. 2028'], ['2026-02-01', '2028-02-29']],
	['addedOn', ['2026/2/1', '2026-12-27 00:00:00'], ['2026-02-01', '2026-12-27']],
	['addedOn', ['2026-02-30', '31.12.85', '27.12.2026 14:02', 'soon'], Array(4).fill('Unread')],
	['soldAt', ['27.12.2026 14:02', '27.12.2026, 14:02:00'], [AT, AT]],
	['soldAt', ['12/27/2026 2:02 PM', '12/27/26 2:02\u202fp.m.'], [AT, AT]],
	['soldAt', ['2026-12-27T13:02:00Z', '2026-12-27 15:02+02:00'], [AT, AT]],
	['soldAt', ['2026-12-27'], [Date.UTC(2026, 11, 26, 23)]],
	['soldAt', ['2026-12-27 25:00', '14:02'], ['Unread', 'Unread']],
	['opensAt', ['14:02:00', '2:02 PM', '12:30 am', '9:05'], ['14:02', '14:02', '00:30', '09:05']],
	['opensAt', ['24:00', '14:02:37', '13:00 PM', '9'], Array(4).fill('Unread')],
	['lasts', ['1 h 30 min', '1,5 h', '1:30', '1:30:00', '-5'], [90, 90, 90, 90, -5]],
	['lasts', ['1.5', 'long'], ['Unread', 'Unread']],
	['plays', ['1:30', '0:01:30'], ['Unread', 90]],
	['isNew', ['x', '1', 'TRUE', 'WAHR', 'ja'], Array(5).fill(true)],
	[
		'isNew',
		['0', 'false', 'FALSCH', 'Nein', '', 'maybe'],
		[...Array(4).fill(false), 'Empty', 'Unread']
	],
	['status', ['CLOSED', 'in  progress', 'new'], ['closed', 'open', 'new']],
	['status', ['open', 'gone'], ['Unread', 'Unread']],
	['soldIn', ['fair,WEB', 'Store,', 'Store, Moon'], [['web', 'fair'], ['store'], 'Unread']],
	['colours', ['Red, green', 'blue,Red'], ['Unread', ['red', 'blue']]],
	['tags', ['a, b', ' c ,', ' '], [['a', 'b'], ['c'], 'Empty'], 'apart'],
	['country', ['de', 'GERMANY', 'Atlantis'], ['DE', 'DE', 'Unread']],
	['contact', [' ada@example.com '], ['ada@example.com']],
	['fee', ['$12.50', 'USD 3', '4 €'], [12.5, 3, 'Unread']]
] as const)('%s reads %j', (head, cells, values, way?: Way) => {
	expect(read(head, cells, way)).toEqual(values);
});

test('a time that the clocks show twice or skip is not guessed', () => {
	expect(reasonOf('soldAt', '2026-10-25 02:30')).toMatch(/show this time twice/);
	expect(reasonOf('soldAt', '2026-03-29 02:30')).toMatch(/skip this time/);
	expect(read('soldAt', ['2026-10-25 02:30+01:00'])).toEqual([Date.UTC(2026, 9, 25, 1, 30)]);
	expect(read('soldAt', ['2026-10-25 04:30'])).toEqual([Date.UTC(2026, 9, 25, 3, 30)]);
});

test('a text that may stand in another language is not guessed', () => {
	expect(reasonOf('Title', 'Stuhl (German)')).toBe(
		'This can be a text in German. Give it a column with the title Title in German.'
	);
	expect(read('Title in English', ['Grammar (German)'])).toEqual(['Grammar (German)']);
	expect(read('Title in German', ['Stuhl'])).toEqual(['Stuhl']);
});

test.each([
	['weight', '12 %', ['12 %'], /percentage can mean two numbers/],
	['weight', '1,23E+12', ['1,23E+12'], /spreadsheet shortened this number/],
	['weight', '12345678901234567890', ['12345678901234567890'], /too many digits/],
	['weight', '5 $', ['5 $', '4 €'], /amounts in \$ and €/],
	['fee', '4 €', ['4 €'], /amount in USD/],
	['addedOn', '31.12.85', ['31.12.85'], /two centuries/],
	['plays', '1:30', ['1:30'], /hours or minutes/],
	['status', 'gone', ['gone'], /one of these: Open, In progress, Closed\.$/],
	['status', 'open', ['open'], /two choices/]
])('%s says why it cannot read %j', (head, cell, cells, reason) => {
	expect(reasonOf(head, cell, cells)).toMatch(reason);
});
