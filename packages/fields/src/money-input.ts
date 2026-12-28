import type { Html } from 'effect/ui/html';
import { cn, Field, Input } from '#repo/components/internal';
import { signOf } from './money.ts';
import { pageLanguage } from './page-language.ts';
import { controlOf, LockedInput } from './parts.ts';
import type { Entered } from './type.ts';

const nameOf = (currency: string) =>
	new Intl.DisplayNames(pageLanguage(), { type: 'currency' }).of(currency);

export const MoneyInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, id, draft, readOnly, busy, autofocus, onChange } = entered;
	const { currency } = field;
	if (readOnly) return LockedInput(h, entered);
	const { options, invalid, describedBy } = controlOf(entered);
	const { sign, isFirst } = signOf(field);
	const room = `${sign.length + 2}ch`;
	return Field(
		h,
		options,
		h.div.class('relative').children(
			h.span
				.class(
					cn(
						'pointer-events-none absolute inset-y-0 flex items-center text-sm text-muted-foreground',
						isFirst ? 'left-2.5' : 'right-2.5'
					)
				)
				.attr('aria-hidden', 'true')
				.children(sign),
			currency !== undefined &&
				h.span.class('sr-only').id(`${id}-currency`).children(nameOf(currency)),
			Input(h, {
				class: 'tabular-nums',
				props: { value: draft },
				onUpdate: ({ value }) => onChange(value)
			})
				.attrs({
					id,
					type: 'text',
					inputmode: field.mayBeNegative ? 'text' : 'decimal',
					autocomplete: 'off',
					autofocus: autofocus ? '' : undefined,
					readonly: busy ? '' : undefined,
					'aria-invalid': invalid ? 'true' : undefined,
					'aria-describedby': [currency && `${id}-currency`, describedBy].filter(Boolean).join(' ')
				})
				.style(isFirst ? { paddingLeft: room } : { paddingRight: room })
		)
	);
};
