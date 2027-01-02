import { Component } from 'effect/ui';
import { cn, Field, labelOf, Textarea } from '#repo/components/internal';
import { formattedType } from './formatted-type.ts';
import { BAR, BOX, TEXT } from './markdown/formatted.ts';
import { Formatted, loadReader, wordsOf } from './markdown/on-demand.ts';
import { controlOf, LOCKED } from './parts.ts';
import { text } from './text.ts';
import type { FieldType } from './type.ts';

const Editor = Component.lazy('FormattedEditor', () =>
	import('./markdown/editor.ts').then(({ FormattedEditor }) => FormattedEditor)
);

export const markdown: FieldType<string> = {
	...text,
	...formattedType(wordsOf),
	load: loadReader,
	input: (h, entered) => {
		const { field, id, lang, draft, readOnly, busy, autofocus, onChange } = entered;
		const { options, invalid, describedBy } = controlOf(entered);
		const still = (className: string, about = describedBy) =>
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
					'aria-describedby': about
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
							busy,
							autofocus,
							invalid,
							describedBy
						},
						onEmit: { Edited: ({ text }) => onChange(text) },
						fallback: ({ _tag }) =>
							_tag === 'Failure'
								? Textarea(h, {
										class: 'max-h-60 resize-none',
										value: draft,
										readonly: busy,
										invalid,
										onUpdate: ({ value }) => onChange(value)
									}).attrs({ id, lang, 'aria-describedby': describedBy })
								: h.div
										.class(BOX)
										.children(
											h.div
												.class(cn(BAR, 'px-3.5 text-sm text-muted-foreground'))
												.id(`${id}-waits`)
												.attr('role', 'status')
												.children('Loading the editor...'),
											still(
												'cursor-progress',
												[describedBy, `${id}-waits`].filter(Boolean).join(' ')
											)
										)
					})
				)
			)
		);
	},
	preload: Editor.preload,
	parse: (draft) => draft
};
