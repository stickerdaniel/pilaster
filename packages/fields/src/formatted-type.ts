import { ClippedText } from '#repo/components/internal';
import { FormattedText } from './markdown/formatted.ts';
import type { FieldType } from './type.ts';

const onOneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

type Formatted = Required<
	Pick<FieldType<string>, 'size' | 'width' | 'cell' | 'display' | 'displayAll' | 'text' | 'change'>
>;

export const formattedType = (
	writtenIn: 'markdown' | 'markup',
	wordsOf: (text: string) => string,
	startOf = wordsOf
): Formatted => {
	const shown: Formatted['displayAll'] = (h, { id }, texts) =>
		FormattedText(h, { key: `text-${id}`, props: { texts, writtenIn } });
	return {
		size: 'wide',
		width: 260,
		cell: (h, { value }) => ClippedText(h, startOf(value)),
		display: (h, { field, value }) => shown(h, field, [{ text: value, language: undefined }]),
		displayAll: shown,
		text: ({ value }) => wordsOf(value),
		change: (...values) => {
			const [before, after] = values.map(({ value }) => wordsOf(value)) as [string, string];
			const [from, to] = values.map(({ value }) => onOneLine(value)) as [string, string];
			return before === after ? [from, to] : [before, after];
		}
	};
};
