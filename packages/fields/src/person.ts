import { Avatar, ClippedText, Skeleton } from '#repo/components/internal';
import { initialsOf } from './initials.ts';
import { TextSkeleton } from './parts.ts';
import { nameOf, relation, RelationInput } from './relation.ts';
import type { FieldType } from './type.ts';

export const person: FieldType<string> = {
	...relation,
	width: 200,
	wholeRow: true,
	skeleton: (h, share) =>
		h.div
			.class('flex items-center gap-2')
			.children(
				Skeleton(h, { class: 'size-8 shrink-0 rounded-full' }),
				h.div.class('min-w-0 flex-1').children(TextSkeleton(h, share))
			),
	cell: (h, shown) =>
		h.div
			.class('flex min-w-0 items-center gap-2')
			.children(
				Avatar(h, { fallback: initialsOf(shown.label) }),
				h.div.class('min-w-0 flex-1 font-medium').children(ClippedText(h, nameOf(shown)))
			),
	display: (h, shown) =>
		h.div
			.class('flex items-start gap-2')
			.children(
				Avatar(h, { fallback: initialsOf(shown.label), class: '-my-0.5 size-6' }),
				h.span.class('font-medium').children(nameOf(shown))
			),
	input: (h, entered) => RelationInput(h, entered, { avatars: true })
};
