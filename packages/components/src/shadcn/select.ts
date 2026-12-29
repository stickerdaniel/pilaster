import * as Schema from 'effect/Schema';
import { UiSchema, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Select as SelectPrimitive, SelectItem } from 'effect/ui/kit';
import { CheckIcon, ChevronDownIcon, Icon } from './icon.ts';

const SelectMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String }
});

const SelectEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } });

export const TRIGGER =
	"flex w-full items-center justify-between gap-1.5 rounded-md border border-input bg-transparent py-2 pr-2 pl-2.5 text-left text-sm whitespace-nowrap shadow-xs outline-hidden transition-field-colors select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:opacity-50 data-readonly:opacity-50 data-[size=default]:h-9 data-[size=sm]:h-8 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

type SelectParts = Component.Headless.Parts<typeof SelectPrimitive>;

export const SelectContent = <Msg>(
	h: Html.H<Msg>,
	select: SelectParts,
	items: ReadonlyArray<typeof SelectItem.Type>
) =>
	select.positioner(h.div.class('m-0 overflow-visible border-0 bg-transparent p-0')).children(
		select
			.popup(
				h.div.class(
					'relative isolate z-50 max-h-(--available-height) min-w-36 overflow-x-hidden overflow-y-auto rounded-md bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10'
				)
			)
			.attr('data-slot', 'select-content')
			.children(
				select.list(h.div.class('w-full min-w-(--anchor-width) p-1')).children(
					items.map(({ value, label }) =>
						select
							.item({
								element: h.div.class(
									"relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
								),
								value
							})
							.attr('data-slot', 'select-item')
							.children(
								select
									.itemIndicator({
										element: h.span.class(
											'absolute end-2 flex size-3.5 items-center justify-center'
										),
										value
									})
									?.children(Icon(h, CheckIcon)),
								select.itemText(h.div).children(label)
							)
					)
				)
			)
	);

export const Select = Html.component({
	name: 'Select',
	props: Schema.Struct({
		id: Schema.optionalKey(Schema.String),
		label: Schema.optionalKey(Schema.String),
		placeholder: Schema.optionalKey(Schema.String),
		items: Schema.Array(SelectItem),
		value: Schema.NullOr(Schema.String),
		readonly: Schema.optionalKey(Schema.Boolean),
		disabled: Schema.optionalKey(Schema.Boolean),
		opens: Schema.optionalKey(Schema.Boolean),
		invalid: Schema.optionalKey(Schema.Boolean),
		describedBy: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
		size: Schema.Literals(['default', 'sm']),
		side: Schema.Literals(['top', 'bottom'])
	}),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: SelectMessage,
	events: SelectEvents,
	restore: false
}).make({
	init: ({ props }) => ({ open: props.opens ?? false }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Chose: ($, { value }) => $.emit(SelectEvents.Picked({ value }))
	},
	view: (h, model) =>
		SelectPrimitive(h, {
			props: {
				open: model.open,
				items: h.props.items,
				value: h.props.value,
				id: h.props.id,
				placeholder: h.props.placeholder,
				readOnly: h.props.readonly,
				disabled: h.props.disabled,
				alignItemWithTrigger: false,
				side: h.props.side,
				align: 'start',
				sideOffset: 4
			},
			onEmit: {
				RequestedOpen: () => SelectMessage.RequestedOpen(),
				RequestedClose: () => SelectMessage.RequestedClose(),
				Picked: ({ value }) =>
					typeof value === 'string' ? SelectMessage.Chose({ value }) : undefined,
				Settled: () => undefined
			},
			view: (select) =>
				h.div.class('contents').children(
					select
						.trigger(h.button.class(TRIGGER))
						.attrs({
							'data-slot': 'select-trigger',
							'data-size': h.props.size,
							'aria-label': h.props.label,
							'aria-invalid': h.props.invalid ? 'true' : undefined,
							'aria-describedby': h.props.describedBy
						})
						.children(
							select
								.value(h.span.class('truncate data-placeholder:text-muted-foreground'))
								.attr('data-slot', 'select-value'),
							Icon(h, ChevronDownIcon, 'text-muted-foreground')
						),
					SelectContent(h, select, h.props.items)
				)
		})
});
