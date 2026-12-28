import type { Html } from 'effect/ui/html';
import { cn, Field } from '#repo/components/internal';
import { LINES, NUMBERS, numbersFor } from './code.ts';
import { controlOf, LOCKED } from './parts.ts';
import type { Entered } from './type.ts';

export const CodeInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, id, lang, draft, readOnly, busy, autofocus, onChange } = entered;
	const { options, invalid, describedBy } = controlOf(entered);
	const language = [field.language?.name, field.syntax].filter(Boolean).join(', ');
	return Field(
		h,
		{ ...options, language },
		h.div
			.class(
				cn(
					'flex max-h-96 min-h-20 overflow-auto rounded-md border border-input shadow-xs has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50 dark:bg-input/30',
					invalid && 'border-destructive dark:border-destructive/50',
					readOnly && LOCKED,
					busy && 'opacity-50'
				)
			)
			.children(
				h.pre
					.class(cn(LINES, NUMBERS, 'min-h-full text-base/6 md:text-xs/5'))
					.attr('aria-hidden', 'true')
					.children(numbersFor(draft)),
				h.div.class('grid h-fit min-h-full min-w-fit flex-1 *:col-start-1 *:row-start-1').children(
					h.pre
						.class(cn(LINES, 'invisible text-base/6 md:text-xs/5'))
						.attr('aria-hidden', 'true')
						.children(`${draft}\n`),
					h.textarea
						.class(
							cn(
								LINES,
								'field-sizing-content size-full resize-none overflow-hidden bg-transparent text-base/6 whitespace-pre outline-hidden md:text-xs/5'
							)
						)
						.attrs({
							id,
							lang,
							wrap: 'off',
							autocapitalize: 'none',
							autocomplete: 'off',
							spellcheck: 'false',
							autofocus: autofocus ? '' : undefined,
							maxlength: field.maxLength === undefined ? undefined : String(field.maxLength),
							readonly: readOnly || busy ? '' : undefined,
							'aria-invalid': invalid ? 'true' : undefined,
							'aria-describedby': describedBy
						})
						.value(draft)
						.on('input', ({ value }) => onChange(value))
				)
			)
	);
};
