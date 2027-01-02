import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox as ComboboxPrimitive } from 'effect/ui/kit';
import { isFoundBy, wholeFirst } from '#repo/core/internal';
import { CHIP, CHIP_INPUT, CHIP_REMOVE, CHIPS } from '../choosing-classes.ts';
import { ItemDetail, NEW } from './combobox.ts';
import { CheckIcon, Icon, XIcon } from './icon.ts';
import { MultiComboboxEvents, MultiComboboxProps } from './multi-combobox.ts';
import { PressAgain, TakeOver } from './take-over.ts';
import { cn } from './utils.ts';
import { Kept } from './waiting.ts';
import { ComboboxPopup } from './whole-combobox.ts';

const MultiComboboxMessage = UiSchema.TaggedEnum({
	Pressed: { isPressed: Schema.Boolean },
	RequestedOpen: {},
	RequestedClose: { dropsText: Schema.Boolean },
	Typed: { text: Schema.String },
	Cleared: {},
	Chose: { values: Schema.Array(Schema.String), text: Schema.String },
	PressedEscape: {}
});

export const PassEscapeOn = Command.make('PassEscapeOn', {}, () =>
	Effect.sync(() => {
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
	})
);

const Box = Html.ref('WholeMultiComboboxBox', 'div');

export const WholeMultiCombobox = Html.component({
	name: 'WholeMultiCombobox',
	props: Schema.Struct({ ...MultiComboboxProps.fields, kept: Kept }),
	model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
	message: MultiComboboxMessage,
	events: MultiComboboxEvents,
	restore: false
}).make({
	init: ($) => {
		const { id, kept } = $.props;
		const { opens, pressedBy } = kept;
		if (!opens || pressedBy === null) return $.set({ open: opens, text: '' });
		return $.set({ open: false, text: '' }).run(
			PressAgain.make({ ref: Box, id, by: pressedBy }).pipe(
				Command.map((isPressed) => MultiComboboxMessage.Pressed({ isPressed }))
			)
		);
	},
	update: {
		Pressed: ($, { isPressed }) =>
			isPressed ? $.model : $.evolve({ open: true }).emit(MultiComboboxEvents.Opened()),
		RequestedOpen: ($) => $.evolve({ open: true }).emit(MultiComboboxEvents.Opened()),
		RequestedClose: ($, { dropsText }) =>
			$.evolve({ open: false }).emit(
				dropsText ? MultiComboboxEvents.Typed({ text: '' }) : MultiComboboxEvents.Left()
			),
		Typed: ($, { text }) => $.evolve({ text }).emit(MultiComboboxEvents.Typed({ text })),
		Cleared: ($) => $.evolve({ text: '' }),
		Chose: ($, picked) =>
			(picked.values.includes(NEW) ? $.set({ open: false, text: '' }) : $).emit(
				MultiComboboxEvents.Picked(picked)
			),
		PressedEscape: ($) => $.run(PassEscapeOn.make().pipe(Command.asNoop))
	},
	view: (h, { open, text }) => {
		const { id, label, items, chosen, readonly, invalid, describedBy } = h.props;
		const box = h.id('box');
		const isFound = isFoundBy(text);
		const offered = items.map(({ value, label, refused, disabled }) => ({
			value,
			label,
			disabled: disabled ?? refused !== undefined
		}));
		return ComboboxPrimitive(h, {
			props: {
				id,
				open,
				multiple: true,
				items: offered,
				filteredItems:
					h.props.filtered || !open
						? undefined
						: offered.filter(({ label }) => isFound(label)).sort(wholeFirst(text)),
				value: chosen.map(({ value }) => value),
				inputValue: text,
				filter: h.props.filtered ? 'none' : 'contains',
				autoHighlight: true,
				readOnly: readonly,
				anchor: box,
				sideOffset: 4
			},
			onEmit: {
				RequestedOpen: () => MultiComboboxMessage.RequestedOpen(),
				RequestedClose: ({ reason }) =>
					MultiComboboxMessage.RequestedClose({ dropsText: reason === 'escape-key' }),
				Picked: ({ value, reason }) => {
					if (reason !== 'escape-key')
						return MultiComboboxMessage.Chose({
							values: Array.isArray(value) ? value : [],
							text: reason === 'item-press' ? '' : text
						});
					return text === '' ? MultiComboboxMessage.PressedEscape() : undefined;
				},
				RequestedInputValue: ({ inputValue, reason }) =>
					reason === 'input-clear'
						? MultiComboboxMessage.Cleared()
						: MultiComboboxMessage.Typed({ text: inputValue }),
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
							.chips(h.div.class(CHIPS))
							.attrs({
								id: box,
								'data-slot': 'combobox-chips',
								'data-readonly': readonly ? '' : undefined,
								'aria-invalid': invalid ? 'true' : undefined,
								'aria-label': label
							})
							.children(
								chosen.map(({ value, label, lang }) =>
									combobox
										.chip({
											element: h.div.class(CHIP),
											value
										})
										.key(value)
										.attr('data-slot', 'combobox-chip')
										.children(
											h.span.class('min-w-0 truncate').attr('lang', lang).children(label),
											!readonly &&
												combobox
													.chipRemove({
														element: h.button.class(CHIP_REMOVE),
														value
													})
													.attrs({
														'data-slot': 'combobox-chip-remove',
														'aria-label': `Remove ${label}`
													})
													.children(Icon(h, XIcon))
										)
								),
								combobox.input(h.input.class(CHIP_INPUT)).attrs({
									'data-slot': 'combobox-chip-input',
									form: 'none',
									'aria-invalid': invalid ? 'true' : undefined,
									'aria-describedby': describedBy,
									autofocus: h.props.autofocus ? '' : undefined,
									placeholder: chosen.length === 0 ? h.props.placeholder : undefined
								})
							),
						ComboboxPopup(
							h,
							combobox,
							{ label, empty: h.props.empty },
							null,
							combobox.items.map((item) => {
								const { lang, detail, refused, draw } =
									items.find(({ value }) => value === item.value) ?? {};
								if (draw) return draw(h, combobox);
								const mark = combobox.itemIndicator({ element: h.span, value: item.value });
								return combobox
									.item({
										element: h.div.class(
											'flex w-full cursor-default items-start gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground'
										),
										value: item.value
									})
									.attr('data-slot', 'combobox-item')
									.children(
										h.span
											.class(
												cn(
													'mt-0.5 grid size-4 shrink-0 place-content-center rounded-[4px] border shadow-xs',
													mark
														? 'border-primary bg-primary text-primary-foreground'
														: 'border-input bg-background dark:bg-input/30',
													refused !== undefined && 'opacity-50'
												)
											)
											.attr('aria-hidden', 'true')
											.children(mark?.children(Icon(h, CheckIcon, 'size-3.5'))),
										h.span.class('grid min-w-0 flex-1').children(
											h.span
												.class(cn('truncate', refused !== undefined && 'text-muted-foreground'))
												.attr('lang', lang)
												.children(item.label),
											[detail, refused].map((line) => line !== undefined && ItemDetail(h, line))
										)
									);
							})
						)
					)
		});
	}
});
