import * as Queue from 'effect/Queue';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { Mount } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { cn } from '../shadcn/utils.ts';
import { wallAt } from './days.ts';
import {
	CalendarDot,
	EntryButton,
	gridRef,
	inColor,
	type CalendarEntry,
	type EntryEvents
} from './entry.ts';
import type { MonthDay, Bar } from './layout.ts';
import { spokenDayOn, shortMonthOn, startText, weekdayOn } from './times.ts';
import { FRAME, HEAD, REGION, TODAY } from './time-grid.ts';

const LINE = 22;
const TOP = 30;

export interface MonthWeek {
	readonly monday: string;
	readonly bars: ReadonlyArray<Bar<CalendarEntry>>;
	readonly days: ReadonlyArray<MonthDay<CalendarEntry>>;
	readonly cut: boolean;
}

export const WatchSize = Mount.makeStream('WatchSize', {}, (node: Element) =>
	Stream.callback<{ readonly width: number; readonly height: number }>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const observer = new ResizeObserver(() =>
					Queue.offerUnsafe(queue, { width: node.clientWidth, height: node.clientHeight })
				);
				observer.observe(node);
				return observer;
			}),
			(observer) => Effect.sync(() => observer.disconnect())
		)
	)
);

export const linesIn = (height: number, weeks: number, phone: boolean) => {
	const free = height / weeks - 1;
	const lines = phone ? (free - 32) / 18 : (free - TOP - 4) / LINE;
	return Math.max(1, Math.floor(lines));
};

export const MonthGrid = <Msg>(
	h: Html.H<Msg>,
	options: EntryEvents<NoInfer<Msg>> & {
		readonly label: string;
		readonly month: string;
		readonly weeks: readonly MonthWeek[];
		readonly now: number;
		readonly phone: boolean;
		readonly counted: (count: number) => string;
		readonly current: string | undefined;
		readonly opened: string | undefined;
		readonly onDay: (picked: { readonly day: string }) => NoInfer<Msg>;
		readonly onHeight: (measured: { readonly height: number }) => NoInfer<Msg>;
	}
) => {
	const { label, month, weeks, now, phone, counted, onDay, onHeight, ...rest } = options;
	const today = wallAt(now).day;
	const shared = { now, ...rest };
	const numberOf = (day: string) =>
		h.span
			.class(
				cn(
					'flex h-6 w-fit min-w-6 items-center justify-center px-1 text-xs font-medium tabular-nums',
					day.slice(0, 7) !== month.slice(0, 7) && 'text-muted-foreground',
					day === today && TODAY
				)
			)
			.children(day.endsWith('-01') ? `${shortMonthOn(day)} 1` : String(Number(day.slice(8))));
	const cellOnPhone = (
		{ bars, cut }: MonthWeek,
		day: MonthDay<CalendarEntry>,
		index: number,
		edge: string
	) => {
		const over = bars.filter(({ first, last }) => first <= index && index <= last);
		const spans = [...over.map(({ span }) => span), ...day.spans];
		const all = counted(spans.length + day.more);
		return h.button
			.key(day.day)
			.class(
				cn(
					'flex min-w-0 flex-col gap-0.5 overflow-hidden px-0.5 py-1 text-left outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset',
					edge
				)
			)
			.attrs({
				type: 'button',
				'aria-label': `Open ${spokenDayOn(day.day)}, ${all}${cut ? ', some are missing' : ''}`,
				'aria-current': day.day === today ? 'date' : undefined
			})
			.on('click', onDay({ day: day.day }))
			.children(
				h.span.class('mx-auto').children(numberOf(day.day)),
				spans.map((entry) =>
					h.span
						.key(entry.id)
						.class(
							'calendar-entry relative block shrink-0 overflow-hidden rounded-[3px] px-1 text-[0.625rem] leading-4 font-medium whitespace-nowrap'
						)
						.attrs({
							'data-bare': '',
							'data-past': entry.to <= now ? '' : undefined,
							'data-outlined': entry.outlined === undefined ? undefined : ''
						})
						.style(inColor(entry.color))
						.children(entry.title)
				),
				(day.more > 0 || cut) &&
					h.span
						.class('px-1 text-[0.6875rem] leading-4 font-medium')
						.children(cut ? 'More' : `+${day.more}`)
			);
	};
	const cell = ({ monday, cut }: MonthWeek, day: MonthDay<CalendarEntry>, edge: string) =>
		h.div
			.key(day.day)
			.class(cn('flex min-w-0 flex-col p-1', edge))
			.children(
				h.button
					.class(
						'mb-0.5 w-fit rounded-md underline-offset-4 outline-hidden hover:underline focus-visible:ring-3 focus-visible:ring-ring/50'
					)
					.attrs({
						type: 'button',
						'aria-label': `Open ${spokenDayOn(day.day)}`,
						'aria-current': day.day === today ? 'date' : undefined
					})
					.on('click', onDay({ day: day.day }))
					.children(numberOf(day.day)),
				day.reserved > 0 && h.span.class('shrink-0').style({ height: `${day.reserved * LINE}px` }),
				day.spans.map((entry) => {
					const isPast = entry.to <= now;
					return EntryButton(h, { ...shared, entry, place: monday })
						.class(
							cn(
								'flex h-5.5 w-full shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-left text-xs whitespace-nowrap outline-hidden hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-muted',
								isPast && 'text-muted-foreground'
							)
						)
						.children(
							CalendarDot(h, {
								color: entry.color,
								class: entry.outlined
									? 'border-[1.5px] border-(--calendar) bg-transparent'
									: isPast
										? 'opacity-50'
										: ''
							}),
							h.span.class('tabular-nums').children(startText(entry.from)),
							h.span.class('overflow-hidden font-medium').children(entry.title)
						);
				}),
				(day.more > 0 || cut) &&
					h.button
						.class(
							'h-5.5 w-full shrink-0 rounded-sm px-1.5 text-left text-xs font-medium outline-hidden hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50'
						)
						.attrs({
							type: 'button',
							'aria-label': `Open ${spokenDayOn(day.day)}, ${cut ? 'some are missing here' : `${day.more} more`}`
						})
						.on('click', onDay({ day: day.day }))
						.children(cut ? 'Not all shown' : `${day.more} more`)
			);
	return h.div
		.ref(gridRef('month'))
		.class(cn(FRAME, REGION))
		.attrs({ 'data-slot': 'calendar-month', role: 'region', 'aria-label': label, tabindex: '-1' })
		.children(
			h.div
				.class(cn(HEAD, 'h-10 items-center'))
				.attr('aria-hidden', 'true')
				.children(
					(weeks[0]?.days ?? []).map(({ day }) =>
						h.span
							.key(day)
							.class(cn('min-w-0 flex-1 px-2 font-medium', phone && 'text-center'))
							.children(phone ? weekdayOn(day).slice(0, 1) : weekdayOn(day))
					)
				),
			h.div
				.class('flex min-h-0 flex-1 flex-col')
				.onMount(WatchSize().pipe(Mount.map(({ height }) => onHeight({ height }))))
				.children(
					weeks.map((week, row) =>
						h.div
							.key(week.monday)
							.class('relative grid min-h-0 flex-1 basis-0 grid-cols-[repeat(7,minmax(0,1fr))]')
							.children(
								week.days.map((day, index) => {
									const edge = cn(index > 0 && 'border-l', row > 0 && 'border-t');
									return phone ? cellOnPhone(week, day, index, edge) : cell(week, day, edge);
								}),
								!phone &&
									week.bars.map(({ span: entry, first, last, lane }) =>
										EntryButton(h, { ...shared, entry, place: week.monday })
											.class(
												'calendar-entry absolute h-5 overflow-hidden rounded-sm pr-1 pl-2.5 text-left text-xs font-medium whitespace-nowrap outline-hidden'
											)
											.style({
												...inColor(entry.color),
												top: `${TOP + (row > 0 ? 1 : 0) + lane * LINE}px`,
												left: `calc(${(first / 7) * 100}% + 4px)`,
												width: `calc(${((last - first + 1) / 7) * 100}% - 8px)`
											})
											.children(entry.title)
									)
							)
					)
				)
		);
};
