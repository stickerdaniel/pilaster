import { ClippedText, CopyButton } from '#repo/components/internal';
import { isEmailAddress } from '#repo/core/internal';
import { OutLink } from './out-link.ts';
import { slug } from './slug.ts';
import type { FieldType, Shown } from './type.ts';

const to = (address: string) =>
	({ href: `mailto:${encodeURIComponent(address).replace('%40', '@')}`, opens: 'mail' }) as const;

const copyOf = ({ field, value, record }: Shown<string>, className: string) => ({
	key: `copy-${field.id}-${record}`,
	props: { text: value, label: `Copy ${field.title}`, class: className }
});

export const email: Pick<FieldType<string>, 'cell' | 'display' | 'parse'> = {
	...slug,
	cell: (h, shown) => {
		const { value, linked } = shown;
		return linked || !isEmailAddress(value)
			? ClippedText(h, value)
			: h.span
					.class('group/copy flex min-w-0 items-center gap-1')
					.children(
						OutLink(h, value, to(value), 'cell'),
						CopyButton(
							h,
							copyOf(
								shown,
								'opacity-0 group-hover/copy:opacity-100 has-focus-visible:opacity-100 pointer-coarse:opacity-100'
							)
						)
					);
	},
	display: (h, shown) =>
		isEmailAddress(shown.value)
			? h.span
					.class('wrap-anywhere')
					.children(
						h.span.class('pr-9').children(OutLink(h, shown.value, to(shown.value), 'page')),
						CopyButton(h, copyOf(shown, '-my-2 -ml-8 align-middle'))
					)
			: h.span.class('wrap-anywhere').children(shown.value)
};
