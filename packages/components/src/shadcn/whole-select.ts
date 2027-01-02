import * as Schema from 'effect/Schema';
import { Command, UiSchema, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Select as SelectPrimitive, type SelectItem } from 'effect/ui/kit';
import { SELECT_ICON, SELECT_TEXT, TRIGGER } from '../choosing-classes.ts';
import {
	SELECT_LIST,
	SELECT_MARK,
	SELECT_POPUP,
	SELECT_POSITIONER,
	SELECT_ROW,
	SELECT_ROW_TEXT
} from '../list-classes.ts';
import { CheckIcon, ChevronDownIcon, Icon } from './icon.ts';
import { SelectEvents, SelectProps } from './select.ts';
import { PressAgain, TakeOver } from './take-over.ts';
import { Kept } from './waiting.ts';

const SelectMessage = UiSchema.TaggedEnum({
	Pressed: { isPressed: Schema.Boolean },
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String }
});

type SelectParts = Component.Headless.Parts<typeof SelectPrimitive>;

export const SelectContent = <Msg>(
	h: Html.H<Msg>,
	select: SelectParts,
	items: readonly SelectItem[]
) =>
	select
		.positioner(h.div.class(SELECT_POSITIONER))
		.attr('data-slot', 'select-positioner')
		.children(
			select
				.popup(h.div.class(SELECT_POPUP))
				.attrs({ 'data-slot': 'select-content', 'data-align-trigger': 'false' })
				.children(
					select.list(h.div.class(SELECT_LIST)).children(
						items.map(({ value, label }) =>
							select
								.item({ element: h.div.class(SELECT_ROW), value })
								.attr('data-slot', 'select-item')
								.children(
									select.itemText(h.div.class(SELECT_ROW_TEXT)).children(label),
									select
										.itemIndicator({ element: h.span.class(SELECT_MARK), value })
										?.children(Icon(h, CheckIcon))
								)
						)
					)
				)
		);

const Box = Html.ref('WholeSelectBox', 'div');

export const WholeSelect = Html.component({
	name: 'WholeSelect',
	props: Schema.Struct({ ...SelectProps.fields, id: Schema.String, kept: Kept }),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: SelectMessage,
	events: SelectEvents,
	restore: false
}).make({
	init: ($) => {
		const { id, kept } = $.props;
		const { opens, pressedBy } = kept;
		if (!opens || pressedBy === null) return $.set({ open: opens });
		return $.set({ open: false }).run(
			PressAgain.make({ ref: Box, id, by: pressedBy }).pipe(
				Command.map((isPressed) => SelectMessage.Pressed({ isPressed }))
			)
		);
	},
	update: {
		Pressed: ($, { isPressed }) => (isPressed ? $.model : $.evolve({ open: true })),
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
				h.div
					.class('contents')
					.ref(Box)
					.onMount(TakeOver({ id: h.props.id, kept: h.props.kept }))
					.children(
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
								select.value(h.span.class(SELECT_TEXT)).attr('data-slot', 'select-value'),
								Icon(h, ChevronDownIcon, SELECT_ICON)
							),
						SelectContent(h, select, h.props.items)
					)
		})
});
