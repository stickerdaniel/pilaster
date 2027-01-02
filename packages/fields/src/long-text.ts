import { cn, Field, Textarea } from '#repo/components/internal';
import { controlOf, LOCKED, placeholderOf } from './parts.ts';
import { text } from './text.ts';
import type { FieldType } from './type.ts';

export const longText: FieldType<string> = {
	...text,
	size: 'long',
	width: 260,
	display: (h, { value }) => h.span.class('whitespace-pre-line').children(value),
	input: (h, entered) => {
		const { field, id, lang, draft, readOnly, busy, autofocus, onChange } = entered;
		const { options, invalid, describedBy } = controlOf(entered);
		return Field(
			h,
			options,
			Textarea(h, {
				class: cn(
					'max-h-60 grow resize-none',
					readOnly && LOCKED,
					readOnly && !busy && 'read-only:opacity-100'
				),
				value: draft,
				readonly: readOnly || busy,
				invalid,
				onUpdate: ({ value }) => onChange(value)
			}).attrs({
				id,
				lang,
				placeholder: placeholderOf(field, entered.placeholder),
				autofocus: autofocus ? '' : undefined,
				'aria-describedby': describedBy
			})
		);
	}
};
