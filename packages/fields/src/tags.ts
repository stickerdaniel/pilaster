import { ClippedText } from '#repo/components/internal';
import { draftOf, listType, type List } from './list.ts';
import { Chips, LockedInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

export const tags: FieldType<List> = {
	...listType((_, list) => list),
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, value.join(', ')),
	display: (h, { value }) =>
		Chips(
			h,
			value.map((tag) => ({ id: tag, name: tag }))
		),
	input: LockedInput,
	draft: draftOf
};
