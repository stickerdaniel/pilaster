import * as Effect from 'effect/Effect';
import { Component, Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { CircleAlertIcon, Icon } from '../shadcn/icon.ts';
import { cn } from '../shadcn/utils.ts';
import { wallAt } from './days.ts';
import { EditTimes } from './edit-times.ts';
import { CalendarDot, inColor } from './dot.ts';
import {
	EntryButton,
	gridRef,
	HOW,
	type CalendarEntry,
	type EntryEvents,
	type Moved
} from './entry.ts';
import { PX, type Dragged } from './ghosts.ts';
import { blocksOn, type Bar, type Block } from './layout.ts';
import { spanText, startText } from './times.ts';

const LINE = 16;
const WIDE = 0.6;
const NARROW = 0.4;
const HOURS = 24;
const BAR = 24;
const ROWS = 4;
const [SLIM, MORNING, LATER] = [640, 353, 401];
const COLUMN = 132;

export const REGION =
	'outline-hidden focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';
export const FRAME = 'flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-md border';
export const HEAD = 'flex shrink-0 border-b bg-muted dark:bg-background';
export const TODAY = 'rounded-md bg-primary text-primary-foreground';
const GUTTER = 'sticky left-0 w-(--gutter) shrink-0';

export interface CalendarColumn {
	readonly key: string;
	readonly day: string;
	readonly blocks: ReadonlyArray<Block<CalendarEntry>>;
	readonly cut?: boolean;
	readonly closed?: boolean;
	readonly head:
		| { readonly weekday: string; readonly date: string; readonly label: string }
		| {
				readonly name: string;
				readonly note?: string | undefined;
				readonly color?: number | undefined;
		  };
}

const StartAtMorning = Mount.make('StartAtMorning', {}, (node: Element) =>
	Effect.sync(() => {
		if (node.scrollTop > 0) return Component.noop;
		const line = node.querySelector<HTMLElement>('[data-slot=calendar-now]')?.offsetTop;
		const first = node.clientWidth < SLIM ? LATER : MORNING;
		const last = first + node.clientHeight - BAR * 4;
		const isSeen = line === undefined || (line >= first && line <= last);
		node.scrollTop = isSeen ? first : line - node.clientHeight / 2;
		return Component.noop;
	})
);

const HoldUnderPointer = Mount.make('HoldUnderPointer', {}, (head: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				let height = head.offsetHeight;
				const resized = new ResizeObserver(() => {
					const by = head.offsetHeight - height;
					height += by;
					const region = head.closest('[role=region]');
					if (region?.matches(':hover')) region.scrollTop += by;
				});
				resized.observe(head);
				return resized;
			}),
			(resized) => Effect.sync(() => resized.disconnect())
		),
		Component.noop
	)
);

const hourText = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;

const CalendarBlock = <Msg>(
	h: Html.H<Msg>,
	{
		block: { span: entry, top, bottom, cut, lane, left, width, seen },
		wide,
		...rest
	}: Omit<Parameters<typeof EntryButton<Msg>>[1], 'entry'> & {
		readonly block: Block<CalendarEntry>;
		readonly wide: boolean;
	}
) => {
	const height = (bottom - top) * PX - 1;
	const lines = Math.floor((height - 4) / LINE);
	const isWide = seen > WIDE;
	const third = wide ? entry.detail : entry.place;
	const hasThird = lines > 3 && isWide && third !== undefined;
	const most = Math.min(3, hasThird ? lines - 2 : lines - 1);
	return EntryButton(h, { ...rest, entry })
		.class(
			cn(
				'calendar-entry absolute flex flex-col justify-start rounded-sm text-left text-xs outline-hidden after:absolute after:inset-0',
				lines < 2 ? 'justify-center after:-inset-y-3.5 md:after:inset-0' : 'overflow-hidden py-0.5',
				width < NARROW ? 'pl-1.75' : 'pr-0.5 pl-2',
				cut === 'end' && 'rounded-b-none',
				cut === 'start' && 'rounded-t-none'
			)
		)
		.style({
			'--calendar': `var(--calendar-${entry.color})`,
			top: `${top * PX}px`,
			height: `${height}px`,
			left: `${left * 100}%`,
			width: `${width * 100}%`,
			zIndex: String(lane + 1)
		})
		.children(
			lines < 2
				? h.span
						.class(
							cn('overflow-hidden font-medium whitespace-nowrap', height < 18 && 'leading-3.5')
						)
						.children(
							entry.title,
							h.span.class('font-normal').children(`, ${startText(entry.from)}`)
						)
				: [
						h.span
							.class(
								cn(
									'shrink-0 font-medium',
									most > 1 ? 'line-clamp-(--most) text-clip' : 'overflow-hidden whitespace-nowrap'
								)
							)
							.style({ '--most': String(most) })
							.children(entry.title),
						h.span
							.class('shrink-0 overflow-hidden whitespace-nowrap tabular-nums')
							.children(isWide ? spanText(entry) : startText(entry.from)),
						hasThird && h.span.class('shrink-0 overflow-hidden whitespace-nowrap').children(third)
					],
			rest.onMove !== undefined &&
				entry.moves !== undefined &&
				cut !== 'end' &&
				h.span.attr('data-slot', 'calendar-end')
		);
};

export interface NewEntry extends Omit<Moved, 'id'> {
	readonly title: string;
	readonly color: number;
}
export const NEW_ENTRY = 'calendar-new-entry';

const NEW =
	'calendar-entry pointer-events-none absolute left-0 z-50 flex w-full flex-col overflow-hidden rounded-sm pl-2 text-left text-xs';
const RING = '0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent)';

const newBlock = <Msg>(
	h: Html.H<Msg>,
	{ title, color, ...time }: NewEntry,
	{ top, bottom, cut }: Pick<Block<CalendarEntry>, 'top' | 'bottom' | 'cut'>
) => {
	const height = (bottom - top) * PX - 1;
	const isShort = height < LINE * 2 + 4;
	return h.div
		.key(NEW_ENTRY)
		.id(cut === 'start' ? `${NEW_ENTRY}-rest` : NEW_ENTRY)
		.class(cn(NEW, isShort ? 'justify-center' : 'py-0.5'))
		.attr('data-slot', NEW_ENTRY)
		.style({ ...inColor(color), top: `${top * PX}px`, height: `${height}px`, boxShadow: RING })
		.children(
			h.span
				.class('shrink-0 truncate font-medium')
				.children(isShort ? `${title}, ${startText(time.from)}` : title),
			!isShort && h.span.class('shrink-0 truncate tabular-nums').children(spanText(time))
		);
};

export const TimeGrid = <Msg, R = never>(
	h: Html.H<Msg>,
	options: EntryEvents<NoInfer<Msg>> & {
		readonly label: string;
		readonly zone: { readonly short: string; readonly long: string };
		readonly columns: readonly CalendarColumn[];
		readonly bars: ReadonlyArray<Bar<CalendarEntry>>;
		readonly now: number;
		readonly onDay: (picked: { readonly day: string }) => NoInfer<Msg>;
		readonly notice?: View.Content<NoInfer<Msg>, R>;
		readonly onNew?: (drawn: Omit<Moved, 'id'>) => NoInfer<Msg>;
		readonly entered?: NewEntry | undefined;
	}
) => {
	const { label, zone, columns, bars, now, notice, onDay, onNew, entered, ...rest } = options;
	const { onMove, onLift } = rest;
	const edit = (edited: Dragged) => {
		if (edited._tag === 'Lifted') return onLift?.(edited);
		return edited._tag === 'Moved' ? onMove?.(edited) : onNew?.(edited);
	};
	const today = wallAt(now);
	const isAmongRooms = columns.some(({ head }) => 'name' in head);
	const rows = Math.max(0, ...bars.map(({ lane }) => lane + 1));
	const columnClass = isAmongRooms ? 'min-w-33 flex-1' : 'min-w-0 flex-1';
	const shared = { now, ...rest };
	const heads = columns.map(({ key, day, head, cut }) =>
		'name' in head
			? h.div
					.key(key)
					.class(cn('px-2', columnClass, 'flex flex-col justify-center'))
					.children(
						h.span
							.class('flex items-center gap-1.5 font-medium')
							.children(
								head.color !== undefined && CalendarDot(h, { color: head.color }),
								h.span.class('truncate').attr('title', head.name).children(head.name)
							),
						head.note !== undefined &&
							h.span.class('truncate pl-3.5 text-xs text-muted-foreground').children(head.note)
					)
			: h.button
					.key(key)
					.class(
						'group flex h-full min-w-0 flex-1 items-center gap-1 overflow-hidden px-2 font-medium whitespace-nowrap outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset'
					)
					.attrs({
						type: 'button',
						'aria-label': `Open ${head.label}${cut ? ', some are missing' : ''}`,
						'aria-current': day === today.day ? 'date' : undefined
					})
					.on('click', onDay({ day }))
					.children(
						head.weekday,
						h.span
							.class(
								cn(
									'leading-6 tabular-nums underline-offset-4 group-hover:underline',
									day === today.day && `${TODAY} px-1.5`
								)
							)
							.children(head.date),
						cut && Icon(h, CircleAlertIcon, 'size-3.5 shrink-0 text-warning-text')
					)
	);
	return h.div
		.class(cn(FRAME, '@container'))
		.attr('data-slot', 'calendar-grid')
		.children(
			onMove && [
				h.p.id(HOW).attr('hidden', '').children('Press Space to move it.'),
				h.p.class('sr-only').attrs({ 'aria-live': 'assertive', 'data-slot': 'calendar-said' })
			],
			h.div
				.ref(gridRef('week'))
				.class(
					cn(
						'min-h-0 flex-1 scroll-pt-16 scroll-pl-(--gutter) overflow-auto rounded-md [overflow-anchor:none]',
						REGION,
						'focus-visible:ring-inset'
					)
				)
				.attrs({
					role: 'region',
					tabindex: '0',
					'aria-label': label,
					'data-scroll': 'calendar',
					'data-stays': ''
				})
				.onMount(StartAtMorning())
				.children(
					h.div
						.class('flex min-w-full flex-col')
						.onMount(EditTimes().pipe(Mount.map((edited) => edit(edited) ?? Component.noop)))
						.style(
							isAmongRooms
								? { width: `max(100%, calc(var(--gutter) + ${columns.length * COLUMN}px))` }
								: {}
						)
						.children(
							h.div
								.class('sticky top-0 z-20')
								.attr('data-slot', 'calendar-head')
								.onMount(HoldUnderPointer())
								.children(
									h.div
										.class(cn(HEAD, isAmongRooms ? 'h-13' : 'h-10'))
										.children(
											h.span
												.class(
													cn(
														GUTTER,
														'z-10 flex items-end justify-end bg-muted pr-2 pb-1 text-[0.625rem] leading-4 whitespace-nowrap text-muted-foreground dark:bg-background'
													)
												)
												.attrs({ title: zone.long })
												.children(zone.short),
											heads
										),
									notice && h.div.class('sticky left-0 w-[100cqw] max-w-full').children(notice),
									rows > 0 &&
										h.div
											.class('flex max-h-26 overflow-y-auto border-b bg-background outline-hidden')
											.attr('tabindex', '-1')
											.children(
												h.span
													.class(
														cn(
															GUTTER,
															'z-10 bg-background pr-2 text-right text-xs leading-7.75 whitespace-nowrap text-muted-foreground'
														)
													)
													.children('All day'),
												h.div
													.class('relative flex min-w-0 flex-1')
													.attr('data-bars', '')
													.style({ height: `${Math.min(rows, ROWS * 4) * BAR + 7}px` })
													.children(
														columns.map(({ key }) =>
															h.span.key(key).class(cn('border-l', columnClass))
														),
														bars.map(({ span: entry, first, last, lane }) =>
															EntryButton(h, {
																...shared,
																entry,
																place: columns[first]?.key ?? ''
															})
																.class(
																	'calendar-entry absolute ml-0.5 h-6 overflow-hidden rounded-sm pr-1 pl-2.5 text-left text-xs font-medium whitespace-nowrap outline-hidden'
																)
																.style({
																	'--calendar': `var(--calendar-${entry.color})`,
																	top: `${4 + lane * BAR}px`,
																	left: `${(first / columns.length) * 100}%`,
																	width: `calc(${((last - first + 1) / columns.length) * 100}% - 9px)`
																})
																.children(
																	!isAmongRooms && entry.place
																		? `${entry.title}, ${entry.place}`
																		: entry.title
																)
														)
													)
											)
								),
							h.div.class('isolate flex h-288').children(
								h.div
									.class(cn(GUTTER, 'z-10 bg-background'))
									.attrs({ 'aria-hidden': 'true', 'data-slot': 'calendar-gutter' })
									.children(
										Array.from({ length: HOURS - 1 }, (_, index) => index + 1).map((hour) =>
											h.span
												.key(String(hour))
												.class(
													'absolute right-2 -translate-y-1/2 text-xs whitespace-nowrap text-muted-foreground tabular-nums'
												)
												.style({ top: `${hour * 60 * PX}px` })
												.children(hourText(hour))
										)
									),
								h.div.class('calendar-hours flex min-w-0 flex-1').children(
									columns.map(({ key, day, blocks, head, cut, closed }, index) =>
										h.div
											.key(key)
											.class(cn('relative isolate border-l select-none', columnClass))
											.attrs({
												'data-column': key,
												'data-day': day,
												'data-name': 'name' in head ? head.name : undefined,
												'data-closed': closed ? '' : undefined,
												'data-free': onNew && !entered && !closed && !cut ? '' : undefined
											})
											.children(
												h.div.class('absolute inset-y-0 right-1.5 left-0.5').children(
													blocks.map((block) =>
														CalendarBlock(h, {
															...shared,
															block,
															place: key,
															wide: isAmongRooms
														})
													)
												),
												h.div
													.class('absolute inset-y-0 right-1.5 left-0.5 empty:hidden')
													.attr('data-ghosts', ''),
												entered && (!isAmongRooms || entered.column === key)
													? h.div
															.class('absolute inset-y-0 right-1.5 left-0.5 empty:hidden')
															.children(
																blocksOn(day, [{ id: '', ...entered }]).map((block) =>
																	newBlock(h, entered, block)
																)
															)
													: null,
												day === today.day &&
													h.span
														.key('now')
														.class(
															'pointer-events-none absolute right-0 -left-px z-50 -mt-px h-0.5 bg-destructive'
														)
														.style({ top: `${today.minute * PX}px` })
														.attr('data-slot', 'calendar-now')
														.children(
															(!isAmongRooms || index === 0) &&
																h.span.class(
																	'absolute -top-[3px] -left-[3px] size-2 rounded-full bg-destructive'
																)
														)
											)
									)
								)
							)
						),
					entered && h.div.class('md:hidden').style({ height: '60dvh' })
				)
		);
};
