import { ClippedText, CopyButton } from '#repo/components';
import { text } from './text.ts';
import type { FieldType, Shown } from './type.ts';

const copyOf = ({ field, value, record }: Shown<string>, className = '') => ({
	key: `copy-${field.id}-${record}`,
	props: { text: value, label: `Copy ${field.title}`, class: className }
});

export const id: FieldType<string> = {
	...text,
	cell: (h, shown) =>
		h.span
			.class('group/copy flex min-w-0 items-center gap-1 font-mono text-xs/5')
			.children(
				ClippedText(h, shown.value),
				CopyButton(
					h,
					copyOf(
						shown,
						'opacity-0 group-hover/copy:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'
					)
				)
			),
	display: (h, shown) =>
		h.span
			.class('flex items-center gap-1 font-mono text-xs/5')
			.children(h.span.class('min-w-0').children(shown.value), CopyButton(h, copyOf(shown)))
};
