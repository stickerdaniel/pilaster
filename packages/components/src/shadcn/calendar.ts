import * as DateTime from 'effect/DateTime';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Calendar as CalendarPrimitive } from 'effect/ui/kit';
import { TIME_LANGUAGE } from '../region.ts';
import { Button } from './button.ts';
import { ChevronLeftIcon, ChevronRightIcon, Icon } from './icon.ts';
import { cn } from './utils.ts';

const dateOf = (day: string) => DateTime.makeUnsafe(`${day}T00:00:00Z`);

const HEAD = 'flex-1 text-center text-[0.8rem] font-normal text-muted-foreground';
const DAY =
	'flex aspect-square w-full items-center justify-center rounded-md leading-none tabular-nums outline-hidden hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 data-outside-month:text-muted-foreground data-today:bg-primary data-today:text-primary-foreground';

export const Calendar = <Msg>(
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
				.root(h.div.class(cn('w-49 shrink-0 text-sm [--cell-size:--spacing(7)]', options.class)))
				.attr('data-slot', 'calendar')
				.children(
					calendar.months.map((month) => {
						const step = (part: typeof calendar.next, icon: typeof ChevronLeftIcon) =>
							Button(h, {
								variant: 'ghost',
								size: 'icon-sm',
								class: 'size-(--cell-size)',
								element: part(h.button)
							}).children(Icon(h, icon));
						return h.div.key('month').children(
							h.div
								.class('flex items-center justify-between')
								.children(
									step(calendar.previous, ChevronLeftIcon).attr(
										'aria-label',
										'Go to the previous month'
									),
									month.heading(h.h2.class('font-medium')).children(month.title),
									step(calendar.next, ChevronRightIcon).attr('aria-label', 'Go to the next month')
								),
							month.grid(h.table.class('mt-2 block w-full border-collapse')).children(
								h.thead
									.class('block')
									.children(
										h.tr
											.class('flex')
											.children(
												calendar.weekdays.map(({ short }, index) =>
													calendar
														.weekday({ element: h.th.class(HEAD), index })
														.children(short.slice(0, 2))
												)
											)
									),
								h.tbody.class('block').children(
									month.weeks.map((week) =>
										h.tr.class('mt-(--week-gap,--spacing(2)) flex w-full').children(
											week.map((date) => {
												const day = DateTime.formatIsoDateUtc(date);
												const isShown = options.shown.includes(day);
												const button = h.button.class(DAY);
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
