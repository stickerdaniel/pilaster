import type { Field } from '#repo/core/internal';
import type { FieldType, Shown } from './type.ts';

export type List = readonly string[];

export const listIn = (draft: string): List => (draft === '' ? [] : JSON.parse(draft));

export const draftOf = (list: List) =>
	list.length === 0 ? '' : JSON.stringify([...new Set(list)]);

const and = (labels: List) =>
	labels.length < 2 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;

export const listType = (
	labelsOf: (field: Field, list: List) => List
): Pick<FieldType<List>, 'size' | 'width' | 'text' | 'tells' | 'parse'> => {
	const lacking = (one: Shown<List>, other: Shown<List>) =>
		labelsOf(
			one.field,
			one.value.filter((value) => !other.value.includes(value))
		);
	return {
		size: 'long',
		width: 200,
		text: ({ field, value }) => labelsOf(field, value).join(', '),
		tells: (before, after) => {
			const told = [
				[lacking(after, before), 'added'] as const,
				[lacking(before, after), 'removed'] as const
			].flatMap(([labels, how]) => (labels.length === 0 ? [] : [`${and(labels)} ${how}`]));
			return told.length === 0 ? 'Order changed' : told.join(', ');
		},
		parse: (draft, { nullable }) => (draft === '' && nullable ? undefined : listIn(draft))
	};
};
