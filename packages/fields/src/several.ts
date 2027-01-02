import { ClippedText } from '#repo/components/internal';
import { labelOf, type Field } from '#repo/core/internal';
import { draftOf, listType, type List } from './list.ts';
import { AbsentChoices, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const inOrder = ({ choices }: Field, list: List) => [
	...choices.filter((value) => list.includes(value)),
	...list.filter((value) => !choices.includes(value))
];

const labelsOf = (field: Field, list: List) =>
	inOrder(field, list).map((value) => labelOf(field, value));

export const choices: FieldType<List> = {
	...listType(labelsOf),
	skeleton: TextSkeleton,
	cell: (h, { field, value }) => ClippedText(h, labelsOf(field, value).join(', ')),
	display: (h, { field, value }) => h.span.children(labelsOf(field, value).join(', ')),
	input: AbsentChoices,
	draft: (value, field) =>
		draftOf(inOrder(field, value).filter((each) => field.choices.includes(each)))
};
