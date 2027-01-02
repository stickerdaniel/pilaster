import * as Schema from 'effect/Schema';
import { Command, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox as ComboboxPrimitive } from 'effect/ui/kit';
import { isFoundBy, wholeFirst } from '#repo/core/internal';
import { Avatar } from './avatar.ts';
import {
	comboboxFace,
	ComboboxEvents,
	ComboboxProps,
	ItemDetail,
	NEW,
	ROW,
	type ComboboxParts
} from './combobox.ts';
import { CheckIcon, Icon, SearchIcon } from './icon.ts';
import { PressAgain, TakeOver } from './take-over.ts';
import { TRIGGER } from '../choosing-classes.ts';
import { Kept } from './waiting.ts';

const ComboboxMessage = UiSchema.TaggedEnum({
	Pressed: { isPressed: Schema.Boolean },
	RequestedOpen: {},
	RequestedClose: {},
	Typed: { text: Schema.String },
	Chose: { value: Schema.String }
});

export const ComboboxPopup = <Msg>(
	h: Html.H<Msg>,
	combobox: Pick<ComboboxParts, 'positioner' | 'popup' | 'list' | 'items'>,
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

const Box = Html.ref('WholeComboboxBox', 'div');

export const WholeCombobox = Html.component({
	name: 'WholeCombobox',
	props: Schema.Struct({ ...ComboboxProps.fields, kept: Kept }),
	model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
	message: ComboboxMessage,
	events: ComboboxEvents,
	restore: false
}).make({
	init: ($) => {
		const { id, kept } = $.props;
		const { opens, pressedBy } = kept;
		if (!opens || pressedBy === null) return $.set({ open: opens, text: '' });
		return $.set({ open: false, text: '' }).run(
			PressAgain.make({ ref: Box, id, by: pressedBy }).pipe(
				Command.map((isPressed) => ComboboxMessage.Pressed({ isPressed }))
			)
		);
	},
	update: {
		Pressed: ($, { isPressed }) =>
			isPressed ? $.model : $.evolve({ open: true }).emit(ComboboxEvents.Opened()),
		RequestedOpen: ($) => $.evolve({ open: true }).emit(ComboboxEvents.Opened()),
		RequestedClose: ($) => $.evolve({ open: false }),
		Typed: ($, { text }) => $.evolve({ text }).emit(ComboboxEvents.Typed({ text })),
		Chose: ($, { value }) => $.emit(ComboboxEvents.Picked({ value }))
	},
	view: (h, { open, text }) => {
		const { id, label, items, chosen, invalid, describedBy, searchable } = h.props;
		const avatar = (initials: string | undefined) =>
			initials !== undefined && Avatar(h, { fallback: initials, class: '-my-0.5 size-6' });
		const isFound = isFoundBy(text);
		const offered = items.map(({ value, label, disabled }) => ({
			value,
			label,
			disabled
		}));
		return ComboboxPrimitive(h, {
			props: {
				id,
				open,
				items: offered,
				filteredItems: h.props.filtered
					? undefined
					: offered.filter(({ label }) => isFound(label)).sort(wholeFirst(text)),
				value: chosen?.value ?? null,
				inputValue: text,
				inputInPopup: true,
				filter: h.props.filtered ? 'none' : 'contains',
				autoHighlight: true,
				placeholder: h.props.placeholder,
				disabled: h.props.disabled,
				readOnly: h.props.readonly,
				side: h.props.side,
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
				h.div
					.class('contents')
					.ref(Box)
					.onMount(TakeOver({ id, kept: h.props.kept }))
					.children(
						combobox
							.trigger(h.button.class(TRIGGER))
							.attrs({
								'data-slot': 'combobox-trigger',
								'data-size': 'default',
								'aria-invalid': invalid ? 'true' : undefined,
								'aria-describedby': describedBy,
								autofocus: h.props.autofocus ? '' : undefined
							})
							.children(comboboxFace(h, h.props)),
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
