import * as Schema from 'effect/Schema';
import { Command, UiSchema, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, ChevronLeftIcon, ChevronRightIcon, cn, Icon } from '#repo/components/internal';
import { daysAfter, monthsAfter, weekdayOf } from '#repo/core/internal';
import { daySpan } from '#repo/fields/internal';
import { Focus } from '../focus.ts';

const WEEK = 7;
const WEEKS = 6;
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const MOVES: Readonly<Record<string, (day: string) => string>> = {
	ArrowLeft: (day) => daysAfter(day, -1),
	ArrowRight: (day) => daysAfter(day, 1),
	ArrowUp: (day) => daysAfter(day, -WEEK),
	ArrowDown: (day) => daysAfter(day, WEEK),
	Home: (day) => daysAfter(day, -weekdayOf(day)),
	End: (day) => daysAfter(day, WEEK - 1 - weekdayOf(day)),
	PageUp: (day) => monthsAfter(day, -1),
	PageDown: (day) => monthsAfter(day, 1)
};

const monthName = new Intl.DateTimeFormat('en', {
	month: 'long',
	year: 'numeric',
	timeZone: 'UTC'
});

const CalendarMessage = UiSchema.TaggedEnum({
	PressedKey: { key: Schema.String, day: Schema.String },
	Turned: { day: Schema.String },
	Pressed: { day: Schema.String }
});
const CalendarEvents = UiSchema.TaggedEnum({
	Picked: { from: Schema.String, to: Schema.String }
});

const CalendarProps = Schema.Struct({
	from: Schema.NullOr(Schema.String),
	to: Schema.NullOr(Schema.String),
	today: Schema.String
});
const CalendarModel = Schema.Struct({
	at: Schema.NullOr(Schema.String),
	start: Schema.NullOr(Schema.String)
});

type Update = Component.Update<
	typeof CalendarModel.Type,
	typeof CalendarMessage.Type,
	typeof CalendarEvents.Type,
	typeof CalendarProps.Type
>;

const CalendarDay = Html.ref('CalendarDay', 'button');

const pressed = ($: Update, day: string) => {
	const { start } = $.model;
	if (start === null) return $.set({ at: day, start: day });
	const [from, to] = start < day ? [start, day] : [day, start];
	return $.set({ at: day, start: null }).emit(CalendarEvents.Picked({ from, to }));
};

export const FilterCalendar = Html.component({
	name: 'FilterCalendar',
	props: CalendarProps,
	model: CalendarModel,
	message: CalendarMessage,
	events: CalendarEvents,
	restore: false
}).make({
	init: () => ({ at: null, start: null }),
	update: {
		PressedKey: ($, { key, day }) => {
			const at = $.model.at ?? day;
			const next = MOVES[key]?.(at);
			return next === undefined
				? pressed($, at)
				: $.evolve({ at: next }).run(
						Focus.make({ ref: CalendarDay.at(next) }).pipe(Command.asNoop)
					);
		},
		Turned: ($, { day }) => $.evolve({ at: day }),
		Pressed: ($, { day }) => pressed($, day)
	},
	view: (h, { at, start }) => {
		const { from, to, today } = h.props;
		const [first, last] = start ? [start, start] : [from ?? to, to ?? from];
		const day = at ?? first ?? today;
		const month = day.slice(0, 7);
		const title = monthName.format(new Date(`${month}-01`));
		const begin = daysAfter(`${month}-01`, -weekdayOf(`${month}-01`));
		const isChosen = (each: string) =>
			first !== null && last !== null && first <= each && each <= last;
		const turn = (label: string, by: number) =>
			Button(h, {
				variant: 'ghost',
				size: 'icon-sm',
				onPress: CalendarMessage.Turned({ day: monthsAfter(day, by) })
			})
				.attr('aria-label', label)
				.children(Icon(h, by < 0 ? ChevronLeftIcon : ChevronRightIcon));
		const cellOf = (each: string) =>
			h.div
				.key(each)
				.class('flex-1')
				.attrs({ role: 'gridcell', 'aria-selected': `${isChosen(each)}` })
				.children(
					h.button
						.ref(CalendarDay.at(each))
						.class(
							cn(
								'h-8 w-full rounded-sm outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50',
								!each.startsWith(month) && 'text-muted-foreground',
								each === today && 'font-medium underline',
								isChosen(each) ? 'bg-muted' : 'hover:bg-muted',
								(each === first || each === last) && 'bg-primary text-primary-foreground'
							)
						)
						.attrs({
							type: 'button',
							tabindex: each === day ? '0' : '-1',
							'aria-label': daySpan(each),
							'aria-current': each === today ? 'date' : undefined
						})
						.on('click', CalendarMessage.Pressed({ day: each }))
						.on(
							'keydown',
							({ key }) =>
								key === 'Enter' || MOVES[key]
									? CalendarMessage.PressedKey({ key, day: each })
									: undefined,
							{ preventDefault: true }
						)
						.children(String(Number(each.slice(8))))
				);
		return h.div.class('flex flex-col gap-1').children(
			h.div
				.class('flex items-center justify-between')
				.children(
					turn('The month before', -1),
					h.h3.class('text-sm font-medium').attr('aria-live', 'polite').children(title),
					turn('The next month', 1)
				),
			h.div
				.class('text-center text-sm tabular-nums')
				.attrs({ role: 'grid', 'aria-label': title })
				.children(
					h.div
						.key('weekdays')
						.class('flex text-xs text-muted-foreground')
						.attr('role', 'row')
						.children(
							WEEKDAYS.map((name) =>
								h.div.key(name).class('flex-1').attr('role', 'columnheader').children(name)
							)
						),
					Array.from({ length: WEEKS }, (_, week) =>
						h.div
							.key(daysAfter(begin, week * WEEK))
							.class('flex pt-0.5')
							.attr('role', 'row')
							.children(WEEKDAYS.map((_, index) => cellOf(daysAfter(begin, week * WEEK + index))))
					)
				)
		);
	}
});
