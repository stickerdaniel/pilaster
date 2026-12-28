import type { FieldType } from './type.ts';

export const LINES = 'px-2.5 py-2 font-mono text-xs/5 tab-4';
export const NUMBERS =
	'sticky left-0 z-10 h-fit shrink-0 border-r bg-muted text-right text-muted-foreground select-none';

export const numbersFor = (code: string) =>
	code
		.split(/\r\n|\r|\n/)
		.map((_, index) => index + 1)
		.join('\n');

export const code: Pick<FieldType<string>, 'display' | 'parse'> = {
	display: (h, { field, value }) =>
		h.div
			.class(
				'flex max-h-96 w-full max-w-full overflow-auto rounded-md border bg-muted/40 outline-hidden focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
			)
			.attrs({
				role: 'region',
				tabindex: '0',
				'aria-label': [field.title, field.language?.name, field.syntax].filter(Boolean).join(', ')
			})
			.children(
				h.pre.class(`${LINES} ${NUMBERS}`).attr('aria-hidden', 'true').children(numbersFor(value)),
				h.pre.class(LINES).children(h.code.children(value))
			),
	parse: (draft) => draft
};
