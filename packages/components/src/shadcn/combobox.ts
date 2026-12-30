import * as Schema from 'effect/Schema';
import { UiSchema, type Component, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox as ComboboxPrimitive } from 'effect/ui/kit';
import { Avatar } from './avatar.ts';
import { CheckIcon, ChevronsUpDownIcon, Icon, SearchIcon } from './icon.ts';
import { TRIGGER } from './select.ts';

const ComboboxMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Typed: { text: Schema.String },
	Chose: { value: Schema.String }
});

const ComboboxEvents = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { value: Schema.String }
});

export const ROW =
	'relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground';

export type ComboboxParts = Component.Headless.Parts<typeof ComboboxPrimitive>;

export const NEW = '+';

type DrawRow = <Msg>(h: Html.H<Msg>, combobox: ComboboxParts) => View.Content<Msg>;
export const Drawn = {
	disabled: Schema.optionalKey(Schema.Boolean),
	draw: Schema.optionalKey(Schema.Unknown as unknown as Schema.Codec<DrawRow, unknown>)
};

const ComboboxItem = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	lang: Schema.optional(Schema.String),
	initials: Schema.optionalKey(Schema.String),
	detail: Schema.optionalKey(Schema.String),
	...Drawn
});

export const ItemDetail = <Msg>(h: Html.H<Msg>, line: string) =>
	h.span.class('text-xs text-pretty text-muted-foreground').children(line);

export const ComboboxPopup = <Msg>(
	h: Html.H<Msg>,
	combobox: ComboboxParts,
	{ label, empty }: { readonly label: string; readonly empty: string },
	search: View.Children<Msg, never>[number],
	items: ReadonlyArray<View.Content<Msg>>
) =>
	combobox.positioner(h.div.class('m-0 overflow-visible border-0 bg-transparent p-0')).children(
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
					.attr('role', 'status')
					.children((combobox.items[0]?.value ?? NEW) === NEW && empty),
				combobox
					.list(
						h.div.class(
							'max-h-72 min-h-0 scroll-py-1 overflow-y-auto overscroll-contain p-1 has-[>.sticky]:scroll-pb-13 data-empty:p-0'
						)
					)
					.attr('aria-label', label)
					.children(items)
			)
	);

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
		opens: Schema.optionalKey(Schema.Boolean)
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
		Chose: ($, { value }) => $.emit(ComboboxEvents.Picked({ value }))
	},
	view: (h, { open, text }) => {
		const { id, label, items, chosen, invalid, describedBy, searchable } = h.props;
		const avatar = (initials: string | undefined) =>
			initials !== undefined && Avatar(h, { fallback: initials, class: '-my-0.5 size-6' });
		return ComboboxPrimitive(h, {
			props: {
				id,
				open,
				items: items.map(({ value, label, disabled }) => ({
					value,
					label,
					disabled
				})),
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
						{ label, empty: h.props.empty },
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
						combobox.items.map((item) => {
							const { initials, lang, detail, draw } =
								items.find(({ value }) => value === item.value) ?? {};
							if (draw) return draw(h, combobox);
							return combobox
								.item({
									element: h.div.class(ROW),
									value: item.value
								})
								.attr('data-slot', 'combobox-item')
								.children(
									avatar(initials),
									h.span
										.class('grid min-w-0')
										.children(
											h.span.class('truncate').attr('lang', lang).children(item.label),
											detail !== undefined && ItemDetail(h, detail)
										),
									combobox
										.itemIndicator({
											element: h.span.class('absolute end-2 flex items-center'),
											value: item.value
										})
										?.children(Icon(h, CheckIcon, 'size-4'))
								);
						})
					)
				)
		});
	}
});
