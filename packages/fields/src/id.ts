import { ClippedText, CopyButton } from '#repo/components/internal';
import { text } from './text.ts';
import type { FieldType, Shown } from './type.ts';

const copyOf = ({ field, value, record }: Shown<string>, className = '') => ({
	key: `copy-${field.id}-${record}`,
	props: { text: value, label: `Copy ${field.title}`, class: className }
});

export const id: FieldType<string> = {
	...text,
	wholeRow: true,
	cell: (h, shown) =>
		h.span
			.class('group/copy flex min-w-0 items-center gap-1 font-mono text-xs/5')
			.children(
				ClippedText(h, shown.value),
				!shown.linked &&
					CopyButton(
						h,
						copyOf(
							shown,
							'opacity-0 group-hover/copy:opacity-100 has-focus-visible:opacity-100 pointer-coarse:opacity-100'
						)
					)
			),
	display: (h, shown) =>
		h.span
			.class('font-mono text-xs')
			.children(
				h.span.class('pr-9').children(shown.value),
				CopyButton(h, copyOf(shown, '-my-2 -ml-8 align-middle'))
			)
};
