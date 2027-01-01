import type { Html } from 'effect/ui/html';
import { Button, Field } from '#repo/components/internal';
import { controlOf, LineControl, LineInput } from './parts.ts';
import { REMOVED, SET, TYPED } from './secret.ts';
import type { Entered } from './type.ts';

const hintIn = ({ field, holds, keeps, placeholder }: Entered<unknown>) => {
	if (!holds) return placeholder;
	if (keeps) return 'Leave empty to keep it';
	return field.nullable ? 'Leave empty to remove it' : placeholder;
};

export const SecretInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, draft, readOnly, busy, holds, keeps, onChange } = entered;
	if (readOnly) return LineInput(h, { ...entered, draft: holds ? SET : (field.whenEmpty ?? '') });
	const isRemoved = draft === REMOVED;
	const shown = isRemoved
		? { ...entered, draft: 'Will be removed when you save', readOnly: true }
		: { ...entered, placeholder: hintIn(entered) };
	const line = LineControl(h, shown, isRemoved ? {} : TYPED);
	const mayRemove = holds && keeps && field.nullable;
	return Field(
		h,
		controlOf(shown).options,
		mayRemove
			? h.div.class('flex items-center gap-2').children(
					line,
					Button(h, {
						variant: 'outline',
						size: 'default',
						props: { type: 'button', disabled: busy },
						onPress: onChange(isRemoved ? '' : REMOVED)
					}).children(
						isRemoved ? 'Keep' : 'Remove',
						h.span.class('sr-only').children(` the ${field.title.toLowerCase()}`)
					)
				)
			: line
	);
};
