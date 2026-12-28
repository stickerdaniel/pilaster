import { ClippedText } from '#repo/components/internal';
import { isWebAddress } from '#repo/core/internal';
import { OutLink } from './out-link.ts';
import { slug } from './slug.ts';
import type { FieldType } from './type.ts';

const to = (href: string) => ({ href, opens: 'newTab' }) as const;

export const url: Pick<FieldType<string>, 'cell' | 'display' | 'parse'> = {
	...slug,
	cell: (h, { value, linked }) =>
		linked || !isWebAddress(value) ? ClippedText(h, value) : OutLink(h, value, to(value), 'cell'),
	display: (h, { value }) =>
		isWebAddress(value)
			? OutLink(h, value, to(value), 'page')
			: h.span.class('wrap-anywhere').children(value)
};
