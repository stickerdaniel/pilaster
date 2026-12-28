import { isSpan, type Contains } from '#repo/core/internal';
import type { AnyBoundField } from './bind.ts';
import { daySpan } from './time.ts';

type Bound = number | string | undefined;

export const narrowedText = (
	{ title, text }: Pick<AnyBoundField, 'title' | 'text'>,
	values: readonly unknown[]
) => {
	const wordOf = (bound: Bound) =>
		typeof bound === 'string' ? daySpan(bound) : text({ value: bound });
	const spanOf = (from: Bound, to: Bound) => {
		if (from === undefined) return `up to ${wordOf(to)}`;
		if (to === undefined) return `from ${wordOf(from)}`;
		if (typeof from === 'string') return daySpan(from, String(to));
		return from === to ? wordOf(from) : `${wordOf(from)} to ${wordOf(to)}`;
	};
	const wordsOf = (value: unknown) => {
		if (isSpan(value)) return spanOf(value.from, value.to);
		return typeof value === 'string' ? value : `contains ${(value as Contains).contains}`;
	};
	const given = values.filter((value) => value !== null).map(wordsOf);
	const none = `o ${title.toLowerCase()}`;
	if (given.length === 0) return `N${none}`;
	return `${title} ${[...given, ...(values.includes(null) ? [`n${none}`] : [])].join(' or ')}`;
};
