import * as Schema from 'effect/Schema';
import { Command, UiSchema, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	CALENDAR,
	CalendarDay as DayButton,
	ChevronLeftIcon,
	ChevronRightIcon,
	cn,
	Icon,
	MONTH,
	monthOn,
	RANGE_END,
	RANGE_MIDDLE,
	RANGE_START,
	STEP,
	WEEK,
	WEEKDAY,
	WEEKDAYS,
	type DayPlace
} from '#repo/components/internal';
import { daysAfter, daysDuring, monthsAfter } from '#repo/core/internal';
import { daySpan } from '#repo/fields/internal';
import { Focus } from '../focus.ts';

const DAYS = 7;
const WEEKS = 6;
const DAY_NAMES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

const CELLS: Readonly<Record<DayPlace, string>> = {
	alone: '',
	start: RANGE_START,
	middle: RANGE_MIDDLE,
	end: RANGE_END
};

const weekStart = (day: string) => daysDuring('this week', day).from;

const MOVES: Readonly<Record<string, (day: string) => string>> = {
	ArrowLeft: (day) => daysAfter(day, -1),
	ArrowRight: (day) => daysAfter(day, 1),
	ArrowUp: (day) => daysAfter(day, -DAYS),
	ArrowDown: (day) => daysAfter(day, DAYS),
	Home: weekStart,
	End: (day) => daysAfter(weekStart(day), DAYS - 1),
	PageUp: (day) => monthsAfter(day, -1),
	PageDown: (day) => monthsAfter(day, 1)
};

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
		const title = monthOn(`${month}-01`);
		const begin = weekStart(`${month}-01`);
		const placeOf = (each: string): DayPlace | undefined => {
			if (first === null || last === null || each < first || last < each) return undefined;
			if (first === last) return 'alone';
			return each === first ? 'start' : each === last ? 'end' : 'middle';
		};
		const turn = (label: string, by: number) =>
			Button(h, {
				variant: 'ghost',
				size: 'icon',
				class: STEP,
				onPress: CalendarMessage.Turned({ day: monthsAfter(day, by) })
			})
				.attr('aria-label', label)
				.children(Icon(h, by < 0 ? ChevronLeftIcon : ChevronRightIcon));
		const cellOf = (each: string) => {
			const place = placeOf(each);
			return h.div
				.key(each)
				.class(cn('flex-1', place && CELLS[place]))
				.attrs({ role: 'gridcell', 'aria-selected': `${place !== undefined}` })
				.children(
					DayButton(h.button.ref(CalendarDay.at(each)), {
						place,
						class: cn(
							'tabular-nums',
							!each.startsWith(month) && 'text-muted-foreground',
							each === today && 'font-medium underline'
						)
					})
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
		};
		return h.div.class(cn(CALENDAR, MONTH)).children(
			h.div
				.class('flex items-center justify-between')
				.children(
					turn('The month before', -1),
					h.h3.class('text-sm font-medium').attr('aria-live', 'polite').children(title),
					turn('The next month', 1)
				),
			h.div
				.class('text-center')
				.attrs({ role: 'grid', 'aria-label': title })
				.children(
					h.div
						.key('weekdays')
						.class(WEEKDAYS)
						.attr('role', 'row')
						.children(
							DAY_NAMES.map((name) =>
								h.div.key(name).class(WEEKDAY).attr('role', 'columnheader').children(name)
							)
						),
					Array.from({ length: WEEKS }, (_, week) =>
						h.div
							.key(daysAfter(begin, week * DAYS))
							.class(WEEK)
							.attr('role', 'row')
							.children(DAY_NAMES.map((_, index) => cellOf(daysAfter(begin, week * DAYS + index))))
					)
				)
		);
	}
});
