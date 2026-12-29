import { labelOf, type Field } from '#repo/core/internal';
import { titlesIn } from '../pages/cell-text.ts';
import { ID, matchedIn, ownerIn, type Takes } from './takes.ts';
import type { Target } from './columns.ts';
import { columnIn } from './values.ts';

export interface Example {
	readonly heads: readonly string[];
	readonly cells: readonly string[];
	readonly needed: readonly string[];
	readonly choices: ReadonlyArray<{ readonly title: string; readonly words: readonly string[] }>;
}

const NUMBERS = ['12', '1', '0', '100', '1000'];
const TEXTS = ['Example', 'Example 1', 'example', 'EX-1', 'A', '12345', '1234567890'];
const WORDS: { readonly [kind in string]?: readonly string[] } = {
	number: NUMBERS,
	money: NUMBERS,
	duration: NUMBERS,
	email: ['name@example.com'],
	url: ['https://example.com'],
	slug: ['example'],
	tags: ['example'],
	date: ['2027-01-31'],
	dateTime: ['2027-01-31 14:30'],
	time: ['14:30'],
	country: ['DE']
};

const wordsFor = (field: Field, takes: Takes) => {
	if (field.kind === 'relation') return [`Name of the ${field.title.toLowerCase()}`];
	if (field.kind === 'boolean') return [takes.field(field.id).text({ value: true })];
	if (field.choices.length > 0) return field.choices.map((value) => labelOf(field, value));
	return WORDS[field.kind] ?? TEXTS;
};

const cellFor = (takes: Takes, target: Target) => {
	const isGood = (cell: string) => {
		const column = columnIn(takes.types, target, [cell]);
		const reading = column._tag === 'Decided' ? column.read(cell) : undefined;
		return reading?._tag === 'Value'
			? target.field.within !== undefined || takes.fits(target.field.id, reading.value)
			: reading?._tag === 'Named';
	};
	return wordsFor(target.field, takes).find(isGood) ?? '';
};

export const exampleOf = (takes: Takes): Example => {
	const { targets, required } = takes;
	const fields = [...new Set(targets.map(ownerIn))].filter((id) => id !== ID).map(takes.field);
	const isTaken = (target: Target | undefined): target is Target =>
		target !== undefined && columnIn(takes.types, target, [])._tag !== 'LeftOut';
	const titles = fields.flatMap(titlesIn);
	const columns = matchedIn(titles, takes).flatMap((target, at) =>
		isTaken(target) ? [{ head: titles[at] ?? '', target }] : []
	);
	return {
		heads: columns.map(({ head }) => head),
		cells: columns.map(({ target }) => cellFor(takes, target)),
		needed: required.flatMap(({ title, isClosed }) => (isClosed ? [] : title)),
		choices: columns.flatMap(({ target: { field, title } }) =>
			field.choices.length > 0
				? [{ title, words: field.choices.map((value) => labelOf(field, value)) }]
				: []
		)
	};
};
