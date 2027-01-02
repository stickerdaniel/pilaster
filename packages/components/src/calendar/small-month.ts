import * as DateTime from 'effect/DateTime';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Calendar as CalendarPrimitive } from 'effect/ui/kit';
import { TIME_LANGUAGE } from '../region.ts';
import { Button } from '../shadcn/button.ts';
import { CalendarDay } from '../shadcn/calendar.ts';
import { ChevronLeftIcon, ChevronRightIcon, Icon } from '../shadcn/icon.ts';
import { cn } from '../shadcn/utils.ts';
import { CALENDAR, GRID, MONTH, STEP, WEEK, WEEKDAY, WEEKDAYS } from './month-classes.ts';

const dateOf = (day: string) => DateTime.makeUnsafe(`${day}T00:00:00Z`);

const DAY =
	'tabular-nums data-outside-month:text-muted-foreground data-today:bg-primary data-today:text-primary-foreground';

export const SmallMonth = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key?: string;
		readonly class?: string;
		readonly day: string;
		readonly month: string;
		readonly today: string;
		readonly shown: readonly string[];
		readonly initialFocus?: View.Part<string, [], never>;
		readonly onDay: (picked: { readonly day: string }) => NoInfer<Msg>;
		readonly onMonth: (picked: { readonly month: string }) => NoInfer<Msg>;
	}
) =>
	CalendarPrimitive(h, {
		key: options.key ?? 'calendar',
		props: {
			value: dateOf(options.day),
			month: dateOf(options.month),
			today: dateOf(options.today),
			firstDayOfWeek: 1,
			locale: TIME_LANGUAGE
		},
		onEmit: {
			Picked: ({ date }) => options.onDay({ day: DateTime.formatIsoDateUtc(date) }),
			RequestedMonth: ({ month }) => options.onMonth({ month: DateTime.formatIsoDateUtc(month) })
		},
		view: (calendar) =>
			calendar
				.root(h.div.class(cn(CALENDAR, 'w-49 shrink-0 [--cell-size:--spacing(7)]', options.class)))
				.attr('data-slot', 'calendar')
				.children(
					calendar.months.map((month) => {
						const step = (part: typeof calendar.next, icon: typeof ChevronLeftIcon) =>
							Button(h, {
								variant: 'ghost',
								size: 'icon',
								class: STEP,
								element: part(h.button)
							}).children(Icon(h, icon));
						return h.div
							.key('month')
							.class(MONTH)
							.children(
								h.div
									.class('flex items-center justify-between')
									.children(
										step(calendar.previous, ChevronLeftIcon).attr(
											'aria-label',
											'Go to the previous month'
										),
										month.heading(h.h2.class('text-sm font-medium')).children(month.title),
										step(calendar.next, ChevronRightIcon).attr('aria-label', 'Go to the next month')
									),
								month.grid(h.table.class(GRID)).children(
									h.thead
										.class('block')
										.children(
											h.tr
												.class(WEEKDAYS)
												.children(
													calendar.weekdays.map(({ short }, index) =>
														calendar
															.weekday({ element: h.th.class(WEEKDAY), index })
															.children(short.slice(0, 2))
													)
												)
										),
									h.tbody.class('block').children(
										month.weeks.map((week) =>
											h.tr.class(cn(WEEK, 'mt-(--week-gap,--spacing(2))')).children(
												week.map((date) => {
													const day = DateTime.formatIsoDateUtc(date);
													const isShown = options.shown.includes(day);
													const button = CalendarDay(h.button, { class: DAY });
													const isFirst = day === options.day && options.initialFocus;
													return month
														.cell({
															element: h.td.class(
																cn(
																	'flex-1 p-0',
																	isShown && 'bg-accent',
																	isShown &&
																		(options.shown.length === 1
																			? 'rounded-md'
																			: 'first:rounded-l-md last:rounded-r-md')
																)
															),
															date
														})
														.children(
															month
																.day({ element: isFirst ? isFirst(button) : button, date })
																.children(String(DateTime.getPartUtc(date, 'day')))
														);
												})
											)
										)
									)
								)
							);
					})
				)
	});
