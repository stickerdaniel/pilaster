import * as Schema from 'effect/Schema';
import { UiSchema, type Component, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox as ComboboxPrimitive } from 'effect/ui/kit';
import { Avatar } from './avatar.ts';
import { CheckIcon, ChevronsUpDownIcon, Icon, PlusIcon, SearchIcon } from './icon.ts';
import { TRIGGER } from './select.ts';
import { cn } from './utils.ts';

const ComboboxMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Typed: { text: Schema.String },
	Chose: { value: Schema.String }
});

const ComboboxEvents = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { value: Schema.String },
	Added: { text: Schema.String }
});

const ComboboxItem = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	lang: Schema.optional(Schema.String),
	initials: Schema.optionalKey(Schema.String)
});

type ComboboxParts = Component.Headless.Parts<typeof ComboboxPrimitive>;

export const Adding = {
	adds: Schema.optional(Schema.Struct({ label: Schema.String, ready: Schema.Boolean })),
	hint: Schema.optional(Schema.String)
};
type Adds = Schema.Schema.Type<(typeof Adding)['adds']>;

export const NEW = '+';

export const newItem = (adds: Adds, text: string) =>
	adds
		? [
				{
					value: NEW,
					label: text.trim() === '' ? adds.label : `${adds.label} “${text.trim()}”`,
					disabled: !adds.ready
				}
			]
		: [];

export const ComboboxPopup = <Msg>(
	h: Html.H<Msg>,
	combobox: ComboboxParts,
	{
		label,
		empty,
		hint
	}: { readonly label: string; readonly empty: string; readonly hint?: string | undefined },
	search: View.Children<Msg, never>[number],
	drawn: (item: ComboboxParts['items'][number]) => View.Content<Msg>
) => {
	const items = combobox.items.filter(({ value }) => value !== NEW);
	const added = combobox.items.find(({ value }) => value === NEW);
	return combobox
		.positioner(h.div.class('m-0 overflow-visible border-0 bg-transparent p-0'))
		.children(
			combobox
				.popup(
					h.div.class(
						'flex max-h-(--available-height) w-(--anchor-width) flex-col overflow-hidden rounded-md bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden'
					)
				)
				.attrs({ 'data-slot': 'combobox-content', 'aria-label': label })
				.children(
					search,
					h.div
						.class('px-4 py-6 text-center text-sm text-pretty empty:hidden')
						.attrs({ role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' })
						.children(
							items.length === 0 && empty,
							items.length === 0 &&
								hint !== undefined &&
								h.p.class('mt-1 text-muted-foreground').children(hint)
						),
					combobox
						.list(
							h.div.class(
								cn(
									'max-h-72 min-h-0 scroll-py-1 overflow-y-auto overscroll-contain p-1 data-empty:p-0',
									added && 'scroll-pb-13'
								)
							)
						)
						.attr('aria-label', label)
						.children(
							items.map(drawn),
							added &&
								h.div
									.key(NEW)
									.class('sticky bottom-0 -mx-1 -mb-1 border-t bg-popover p-1 not-first:mt-1')
									.children(
										combobox
											.item({
												element: h.div.class(
													'flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground'
												),
												value: NEW
											})
											.attr('data-slot', 'combobox-item')
											.children(
												Icon(h, PlusIcon, 'size-4 shrink-0 text-muted-foreground'),
												h.span.class('min-w-0 truncate').children(added.label)
											)
									)
						)
				)
		);
};

export const Combobox = Html.component({
	name: 'Combobox',
	props: Schema.Struct({
		id: Schema.String,
		label: Schema.String,
		placeholder: Schema.String,
		empty: Schema.String,
		items: Schema.Array(ComboboxItem),
		chosen: Schema.NullOr(ComboboxItem),
		filtered: Schema.Boolean,
		searchable: Schema.Boolean,
		disabled: Schema.Boolean,
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean,
		opens: Schema.optionalKey(Schema.Boolean),
		...Adding
	}),
	model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
	message: ComboboxMessage,
	events: ComboboxEvents,
	restore: false
}).make({
	init: ({ props }) => ({ open: props.opens ?? false, text: '' }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Typed: ($, { text }) => $.evolve({ text }).emit(ComboboxEvents.Typed({ text })),
		Chose: ($, { value }) =>
			$.emit(
				value === NEW
					? ComboboxEvents.Added({ text: $.model.text.trim() })
					: ComboboxEvents.Picked({ value })
			)
	},
	view: (h, { open, text }) => {
		const { id, label, items, chosen, invalid, describedBy, searchable } = h.props;
		const avatar = (initials: string | undefined) =>
			initials !== undefined && Avatar(h, { fallback: initials, class: '-my-0.5 size-6' });
		return ComboboxPrimitive(h, {
			props: {
				id,
				open,
				items: [
					...items.map(({ value, label }) => ({ value, label })),
					...newItem(h.props.adds, text)
				],
				value: chosen?.value ?? null,
				inputValue: text,
				inputInPopup: true,
				filter: h.props.filtered ? 'none' : 'contains',
				autoHighlight: true,
				placeholder: h.props.placeholder,
				disabled: h.props.disabled,
				readOnly: h.props.readonly,
				align: 'start',
				sideOffset: 4
			},
			onEmit: {
				RequestedOpen: () => ComboboxMessage.RequestedOpen(),
				RequestedClose: ({ reason }) =>
					reason === 'none' ? undefined : ComboboxMessage.RequestedClose(),
				Picked: ({ value }) =>
					typeof value === 'string' ? ComboboxMessage.Chose({ value }) : undefined,
				RequestedInputValue: ({ inputValue }) => ComboboxMessage.Typed({ text: inputValue }),
				Highlighted: () => undefined,
				Settled: () => undefined
			},
			view: (combobox) =>
				h.div.class('contents').children(
					combobox
						.trigger(h.button.class(TRIGGER))
						.attrs({
							'data-slot': 'combobox-trigger',
							'data-size': 'default',
							'aria-invalid': invalid ? 'true' : undefined,
							'aria-describedby': describedBy,
							autofocus: h.props.autofocus ? '' : undefined
						})
						.children(
							h.span.class('flex min-w-0 flex-1 items-center gap-2').children(
								avatar(chosen?.initials),
								h.span
									.class(chosen ? 'truncate' : 'truncate text-muted-foreground')
									.attr('lang', chosen?.lang)
									.children(chosen?.label ?? h.props.placeholder)
							),
							Icon(h, ChevronsUpDownIcon, 'text-muted-foreground')
						),
					ComboboxPopup(
						h,
						combobox,
						{ label, empty: h.props.empty, hint: h.props.hint },
						h.div
							.class(
								searchable
									? 'm-1 mb-0 flex h-9 shrink-0 items-center gap-2 rounded-lg border border-input/30 bg-input/30 px-2 md:h-8'
									: 'sr-only'
							)
							.children(
								Icon(h, SearchIcon, 'size-4 shrink-0 opacity-50'),
								combobox
									.input(
										h.input.class(
											'w-full min-w-0 bg-transparent text-base outline-hidden placeholder:text-muted-foreground md:text-sm'
										)
									)
									.attrs({
										form: 'none',
										inputmode: searchable ? undefined : 'none',
										'aria-label': `Search ${label.toLowerCase()}`,
										placeholder: 'Search...'
									})
							),
						(item) => {
							const { initials, lang } = items.find(({ value }) => value === item.value) ?? {};
							return combobox
								.item({
									element: h.div.class(
										'relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground'
									),
									value: item.value
								})
								.attr('data-slot', 'combobox-item')
								.children(
									avatar(initials),
									h.span.class('min-w-0 truncate').attr('lang', lang).children(item.label),
									combobox
										.itemIndicator({
											element: h.span.class('absolute end-2 flex items-center'),
											value: item.value
										})
										?.children(Icon(h, CheckIcon, 'size-4'))
								);
						}
					)
				)
		});
	}
});
