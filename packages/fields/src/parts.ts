import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { withArticle, type Field } from '#repo/core';
import { cn, Field as FieldBox, Input, leftOf, noteOf, Select, Skeleton } from '#repo/components';
import type { Entered } from './type.ts';

export const TextSkeleton = <Msg>(h: Html.H<Msg>, share: string): View.Content<Msg> =>
	h.div
		.class('flex h-5 items-center')
		.children(Skeleton(h, { class: 'h-4' }).style({ width: share }));

export const controlOf = <Msg>(entered: Entered<Msg>) => {
	const { field, id, draft, readOnly, help, error, reserved, remedy } = entered;
	const left =
		readOnly || field.maxLength === undefined ? undefined : field.maxLength - draft.length;
	const note = entered.describedBy ?? ((error ?? help) ? noteOf(id) : undefined);
	return {
		options: {
			id,
			label: field.title,
			optional: field.optional && !readOnly,
			help,
			error,
			reserved,
			remedy,
			left
		},
		invalid: entered.invalid === true || error !== undefined,
		describedBy:
			[note, left === undefined ? undefined : leftOf(id)].filter(Boolean).join(' ') || undefined
	};
};

const MADE_ON_SAVE = 'Set when you save';

export const placeholderOf = ({ madeOnSave }: Field) => (madeOnSave ? MADE_ON_SAVE : undefined);

export const LOCKED = 'border-transparent bg-muted shadow-none dark:bg-muted/60';

export const LineInput = <Msg>(
	h: Html.H<Msg>,
	entered: Entered<Msg>,
	attrs: Readonly<Record<string, string>> = {}
) => {
	const { field, id, draft, readOnly, busy, autofocus, onChange } = entered;
	const { options, invalid, describedBy } = controlOf(entered);
	return FieldBox(
		h,
		options,
		Input(h, {
			class: cn(
				draft === '' && 'text-muted-foreground',
				readOnly && LOCKED,
				readOnly && !busy && 'read-only:opacity-100'
			),
			props: { value: draft },
			onUpdate: ({ value }) => onChange(value)
		}).attrs({
			id,
			placeholder: placeholderOf(field),
			autofocus: autofocus ? '' : undefined,
			readonly: readOnly || busy ? '' : undefined,
			maxlength: field.maxLength === undefined ? undefined : String(field.maxLength),
			'aria-invalid': invalid ? 'true' : undefined,
			'aria-describedby': describedBy,
			...attrs
		})
	);
};

export const LockedInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) =>
	LineInput(h, { ...entered, draft: entered.text });

export const chooseOne = (title: string) => `Choose ${withArticle(title.toLowerCase())}`;

export const NONE = { value: '', label: 'None' };
export const ANY = '*';

export const SelectInput = <Msg>(
	h: Html.H<Msg>,
	entered: Entered<Msg>,
	items: ReadonlyArray<{ readonly value: string; readonly label: string }>
) => {
	const { field, id, draft, readOnly, busy, onChange } = entered;
	if (readOnly) return LockedInput(h, entered);
	const { options, invalid, describedBy } = controlOf(entered);
	const none = { ...NONE, label: placeholderOf(field) ?? NONE.label };
	return FieldBox(
		h,
		options,
		Select(h, {
			key: field.id,
			props: {
				id,
				placeholder: placeholderOf(field) ?? chooseOne(field.title),
				items: [...(field.optional && draft !== '' ? [none] : []), ...items],
				value: draft || null,
				readonly: busy,
				invalid,
				describedBy,
				size: 'default',
				side: 'bottom'
			},
			onEmit: { Picked: ({ value }) => onChange(value) }
		})
	);
};
