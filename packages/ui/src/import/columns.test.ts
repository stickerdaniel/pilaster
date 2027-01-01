import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { Languages, fieldOf } from '#repo/core/internal';
import { matched, targetsOf } from './columns.ts';

const titled = (title: string) => Schema.String.annotate({ title });
const fieldsOf = (fields: Readonly<Record<string, Schema.Constraint>>) =>
	targetsOf(Object.entries(fields).map(([id, schema]) => fieldOf(id, schema)));
const found = (heads: readonly string[], fields: Readonly<Record<string, Schema.Constraint>>) =>
	matched(heads, fieldsOf(fields)).map((target) => target?.field.id);

test('columns are matched by the title and by the name in the code', () => {
	const fields = { name: Schema.String, price: Schema.Number, supplierId: titled('Supplier') };
	expect(found(['Name', 'PRICE', 'supplier-id', 'Colour', 'name'], fields)).toEqual([
		'name',
		'price',
		'supplierId',
		undefined,
		undefined
	]);
	expect(found([' Supplier ', '', '#'], fields)).toEqual(['supplierId', undefined, undefined]);
});

test('a column is matched without its marks, and by the exact title where two differ in marks', () => {
	expect(found(['Grosse'], { size: titled('Größe') })).toEqual(['size']);
	expect(found(['Größe'], { size: titled('Grosse') })).toEqual(['size']);
	const two = { first: titled('Bar'), second: titled('Bär') };
	expect(found(['Bär', 'Bar'], two)).toEqual(['second', 'first']);
	expect(found(['bar'], two)).toEqual([undefined]);
});

test('a column that fits two fields is matched to neither', () => {
	const fields = { net: titled('Price €'), gross: titled('Price $') };
	expect(found(['price'], fields)).toEqual([undefined]);
	expect(found(['Price €', 'Price'], fields)).toEqual(['net', undefined]);
	expect(found(['Price $', 'Price €'], fields)).toEqual(['gross', 'net']);
});

test('a text in several languages has a column for each, and its bare title is the first one', () => {
	const { text } = Languages({ en: 'English', de: 'German' });
	const fields = { title: text(Schema.String) };
	expect(found(['Title'], fields)).toEqual(['title.en']);
	expect(found(['Title in German', 'title.en'], fields)).toEqual(['title.de', 'title.en']);
	expect(found(['Title (German)', 'Title (English)'], fields)).toEqual(['title.de', 'title.en']);
	expect(found(['Title', 'Title in English'], fields)).toEqual(['title.en', undefined]);
});

test('a field takes the other headings that its schema names', () => {
	const headings = ['Art. no.', 'Item code'];
	const fields = { sku: Schema.String.annotate({ title: 'SKU', admin: { headings } }) };
	for (const head of ['SKU', 'art no', 'ITEM CODE', 'sku'])
		expect(found([head], fields)).toEqual(['sku']);
	expect(found(['Number'], fields)).toEqual([undefined]);
});
