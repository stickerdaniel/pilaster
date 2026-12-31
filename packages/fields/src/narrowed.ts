import { isPresent, isSpan, type Contains } from '#repo/core/internal';
import type { AnyBoundField } from './bind.ts';
import { daySpan } from './time.ts';

type Bound = number | string | undefined;

export const narrowedText = (
	{ text }: Pick<AnyBoundField, 'text'>,
	values: readonly unknown[],
	nameOf: (value: string | boolean) => string = String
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
		if (value === null) return 'none';
		if (isPresent(value)) return 'has a value';
		if (isSpan(value)) return spanOf(value.from, value.to);
		return typeof value === 'object'
			? `contains "${(value as Contains).contains}"`
			: nameOf(value as string | boolean);
	};
	const given = values.filter((value) => value !== null);
	return [...given, ...(values.includes(null) ? [null] : [])].map(wordsOf).join(' or ');
};
