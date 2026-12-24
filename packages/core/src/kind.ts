import * as Schema from 'effect/Schema';

export type Size = 'short' | 'long' | 'wide';

export const Kind = Schema.Literals([
	'text',
	'number',
	'money',
	'date',
	'dateTime',
	'boolean',
	'choice',
	'relation',
	'address',
	'email',
	'slug',
	'longText',
	'checkboxes',
	'markdown',
	'code',
	'keyValue',
	'file'
]);
export type Kind = typeof Kind.Type;

export const SIZES: Readonly<Record<Kind, Size>> = {
	text: 'short',
	number: 'short',
	money: 'short',
	date: 'short',
	dateTime: 'short',
	boolean: 'short',
	choice: 'short',
	relation: 'short',
	address: 'short',
	email: 'short',
	slug: 'short',
	longText: 'long',
	checkboxes: 'long',
	markdown: 'wide',
	code: 'wide',
	keyValue: 'wide',
	file: 'wide'
};
