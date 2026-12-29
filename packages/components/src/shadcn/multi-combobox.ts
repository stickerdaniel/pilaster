import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox as ComboboxPrimitive } from 'effect/ui/kit';
import { Adding, ComboboxPopup, NEW, newItem } from './combobox.ts';
import { CheckIcon, Icon, XIcon } from './icon.ts';
import { cn } from './utils.ts';

const MultiComboboxMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: { dropsText: Schema.Boolean },
	Typed: { text: Schema.String },
	Cleared: {},
	Chose: { values: Schema.Array(Schema.String), text: Schema.String },
	PressedEscape: {}
});

const MultiComboboxEvents = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { values: Schema.Array(Schema.String), text: Schema.String },
	Added: { text: Schema.String },
	Left: {}
});

const Item = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	lang: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	detail: Schema.optionalKey(Schema.String),
	refused: Schema.optionalKey(Schema.String)
});

const PassEscapeOn = Command.make('PassEscapeOn', {}, () =>
	Effect.sync(() => {
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
	})
);

const BOX =
	'flex min-h-9 w-full min-w-0 cursor-text flex-wrap items-center gap-1 rounded-md border border-input bg-transparent px-1.5 py-1 shadow-xs transition-field-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 data-readonly:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40';
const CHIP =
	'flex h-6 max-w-full min-w-0 items-center gap-1 rounded-sm bg-secondary px-1.5 text-xs font-medium text-secondary-foreground outline-hidden focus:bg-primary focus:text-primary-foreground max-md:h-7';

export const MultiCombobox = Html.component({
	name: 'MultiCombobox',
	props: Schema.Struct({
		id: Schema.String,
		label: Schema.String,
		placeholder: Schema.String,
		empty: Schema.String,
		items: Schema.Array(Item),
		chosen: Schema.Array(Item),
		filtered: Schema.Boolean,
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean,
		...Adding
	}),
	model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
	message: MultiComboboxMessage,
	events: MultiComboboxEvents,
	restore: false
}).make({
	init: () => ({ open: false, text: '' }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($, { dropsText }) =>
			$.evolve({ open: false }).emit(
				dropsText ? MultiComboboxEvents.Typed({ text: '' }) : MultiComboboxEvents.Left()
			),
		Typed: ($, { text }) => $.evolve({ text }).emit(MultiComboboxEvents.Typed({ text })),
		Cleared: ($) => $.evolve({ text: '' }),
		Chose: ($, picked) =>
			picked.values.includes(NEW)
				? $.set({ open: false, text: '' }).emit(
						MultiComboboxEvents.Added({ text: $.model.text.trim() })
					)
				: $.emit(MultiComboboxEvents.Picked(picked)),
		PressedEscape: ($) => $.run(PassEscapeOn.make().pipe(Command.asNoop))
	},
	view: (h, { open, text }) => {
		const { id, label, items, chosen, readonly, invalid, describedBy } = h.props;
		const box = h.id('box');
		return ComboboxPrimitive(h, {
			props: {
				id,
				open,
				multiple: true,
				items: [
					...items.map(({ value, label, refused }) => ({
						value,
						label,
						disabled: refused !== undefined
					})),
					...newItem(h.props.adds, text)
				],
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
				h.div.class('contents').children(
					combobox
						.chips(h.div.class(BOX))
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
										element: h.div.class(cn(CHIP, !readonly && 'pr-0')),
										value
									})
									.key(value)
									.attr('data-slot', 'combobox-chip')
									.children(
										h.span.class('min-w-0 truncate').attr('lang', lang).children(label),
										!readonly &&
											combobox
												.chipRemove({
													element: h.button.class(
														'grid size-6 shrink-0 cursor-default place-content-center rounded-sm opacity-70 hover:opacity-100 max-md:size-7'
													),
													value
												})
												.attr('aria-label', `Remove ${label}`)
												.children(Icon(h, XIcon, 'size-3.5'))
									)
							),
							combobox
								.input(
									h.input.class(
										'h-6 min-w-24 flex-1 bg-transparent px-1 text-base outline-hidden placeholder:text-muted-foreground max-md:h-7 md:text-sm'
									)
								)
								.attrs({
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
						{ label, empty: h.props.empty, hint: h.props.hint },
						null,
						(item) => {
							const { lang, detail, refused } =
								items.find(({ value }) => value === item.value) ?? {};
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
										[detail, refused].map(
											(line) =>
												line !== undefined &&
												h.span.class('text-xs text-pretty text-muted-foreground').children(line)
										)
									)
								);
						}
					)
				)
		});
	}
});
