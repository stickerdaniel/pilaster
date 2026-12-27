import { Component } from 'effect/ui';
import { ClippedText, cn, Field, labelOf, Textarea } from '#repo/components/internal';
import { BAR, BOX, Formatted, FormattedText, TEXT } from './markdown/formatted.ts';
import { plain } from './markdown/text.ts';
import { controlOf, LOCKED } from './parts.ts';
import { text } from './text.ts';
import type { FieldType } from './type.ts';

const Editor = Component.lazy('FormattedEditor', () =>
	import('./markdown/editor.ts').then(({ FormattedEditor }) => FormattedEditor)
);

const onOneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

const shown: NonNullable<FieldType<string>['displayAll']> = (h, { id }, texts) =>
	FormattedText(h, { key: `text-${id}`, props: { texts } });

export const markdown: FieldType<string> = {
	...text,
	size: 'wide',
	width: 260,
	cell: (h, { value }) => ClippedText(h, plain(value)),
	display: (h, { field, value }) => shown(h, field, [{ text: value, language: undefined }]),
	displayAll: shown,
	text: ({ value }) => plain(value),
	change: (...values) => {
		const [before, after] = values.map(({ value }) => plain(value)) as [string, string];
		const [from, to] = values.map(({ value }) => onOneLine(value)) as [string, string];
		return before === after ? [from, to] : [before, after];
	},
	input: (h, entered) => {
		const { field, id, lang, draft, readOnly, busy, autofocus, onChange } = entered;
		const { options, invalid, describedBy } = controlOf(entered);
		const still = (className: string) =>
			h.div
				.class(cn('formatted', TEXT, className))
				.attrs({
					id,
					lang,
					role: 'textbox',
					tabindex: '0',
					autofocus: autofocus ? '' : undefined,
					'aria-multiline': 'true',
					'aria-readonly': 'true',
					'aria-invalid': invalid ? 'true' : undefined,
					'aria-labelledby': labelOf(id),
					'aria-describedby': describedBy
				})
				.children(Formatted(h, draft));
		if (readOnly) return Field(h, options, still(cn(BOX, LOCKED, busy && 'opacity-50')));
		return h.div.class('grid min-w-0 md:mb-5').children(
			Field(
				h,
				options,
				h.div.class('grid grow grid-cols-1 *:col-start-1 *:row-start-1').children(
					Editor(h, {
						key: field.id,
						props: {
							id,
							lang,
							text: draft,
							maxLength: field.maxLength,
							busy,
							autofocus,
							invalid,
							describedBy
						},
						onEmit: { Edited: ({ text }) => onChange(text) },
						fallback: ({ _tag }) =>
							_tag === 'Failure'
								? Textarea(h, {
										value: draft,
										readonly: busy,
										invalid,
										onUpdate: ({ value }) => onChange(value)
									}).attrs({ id, lang, 'aria-describedby': describedBy })
								: h.div.class(BOX).children(h.div.class(BAR), still(''))
					})
				)
			)
		);
	},
	preload: Editor.preload,
	parse: (draft) => draft
};
