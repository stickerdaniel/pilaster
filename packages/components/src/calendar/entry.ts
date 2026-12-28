import { Html } from 'effect/ui/html';
import { cn } from '../shadcn/utils.ts';
import { wallAt, type CalendarView } from './days.ts';
import { lastDayOf, type Span } from './layout.ts';
import { isWholeDays, spanText, spokenDayOn } from './times.ts';

const COLORS = 6;

export interface CalendarEntry extends Span {
	readonly title: string;
	readonly place?: string | undefined;
	readonly detail?: string | undefined;
	readonly color: number;
	readonly outlined?: string | undefined;
}

export const colorAt = (index: number) => (index % COLORS) + 1;

export const colorOf = (id: string) => {
	let hash = 0;
	for (const letter of id) hash = (Math.imul(hash, 31) + (letter.codePointAt(0) ?? 0)) >>> 0;
	return colorAt(hash);
};

export const inColor = (color: number) => ({ '--calendar': `var(--calendar-${color})` });

export const EntryRef = Html.ref('CalendarEntry', 'button');
const GridRef = Html.ref('CalendarGrid', 'div');
export const gridRef = (view: CalendarView) => GridRef.at(view === 'month' ? 'month' : 'time');

export const entryId = (place: string, id: string) => `entry ${place} ${id}`;

const spokenText = (entry: CalendarEntry) => {
	const { title, place, from, outlined } = entry;
	const [first, last] = [wallAt(from).day, lastDayOf(entry)];
	const days =
		first === last ? spokenDayOn(first) : `${spokenDayOn(first)} to ${spokenDayOn(last)}`;
	const time = isWholeDays(entry) ? 'all day' : spanText(entry);
	return [title, place, days, time, outlined].filter(Boolean).join(', ');
};

export const CalendarDot = <Msg>(
	h: Html.H<Msg>,
	{ color, class: extra }: { readonly color: number; readonly class?: string }
) =>
	h.span
		.class(cn('size-2 shrink-0 rounded-full bg-(--calendar)', extra))
		.style(inColor(color))
		.attr('data-slot', 'calendar-dot');

export interface EntryEvents<Msg> {
	readonly onOpen: (opened: { readonly id: string; readonly place: string }) => Msg;
	readonly onFocus?: (focused: { readonly id: string; readonly place: string }) => Msg;
	readonly onArrow?: (pressed: { readonly key: string }) => Msg;
	readonly current?: string | undefined;
	readonly opened?: string | undefined;
}

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

export const EntryButton = <Msg>(
	h: Html.H<Msg>,
	options: EntryEvents<NoInfer<Msg>> & {
		readonly entry: CalendarEntry;
		readonly place: string;
		readonly now: number;
	}
) => {
	const { entry, place, now, current, opened, onOpen, onFocus, onArrow } = options;
	const id = entryId(place, entry.id);
	return h.button
		.key(id)
		.id(id)
		.ref(EntryRef.at(id))
		.attrs({
			type: 'button',
			tabindex: !onArrow || id === current ? '0' : '-1',
			'aria-label': spokenText(entry),
			'aria-haspopup': 'dialog',
			'aria-expanded': `${id === opened}`,
			'data-slot': 'calendar-entry',
			'data-past': entry.to <= now ? '' : undefined,
			'data-outlined': entry.outlined === undefined ? undefined : ''
		})
		.style(inColor(entry.color))
		.on('click', onOpen({ id: entry.id, place }))
		.on('focus', () => (id === current ? undefined : onFocus?.({ id: entry.id, place })))
		.on(
			'keydown',
			({ key, ctrl, meta, alt, shift }) =>
				ARROWS.includes(key) && !ctrl && !meta && !alt && !shift ? onArrow?.({ key }) : undefined,
			{ preventDefault: true }
		);
};
