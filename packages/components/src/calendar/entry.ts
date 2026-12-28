import { Html } from 'effect/ui/html';
import { cn } from '../shadcn/utils.ts';
import type { CalendarView } from './days.ts';
import type { Span } from './layout.ts';
import { spokenSpan } from './times.ts';

const COLORS = 6;

export interface CalendarEntry extends Span {
	readonly title: string;
	readonly place?: string | undefined;
	readonly detail?: string | undefined;
	readonly color: number;
	readonly outlined?: string | undefined;
	readonly moves?: 'in time' | 'anywhere' | undefined;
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

const spokenText = (entry: CalendarEntry) =>
	[entry.title, entry.place, spokenSpan(entry), entry.outlined].filter(Boolean).join(', ');

export const CalendarDot = <Msg>(
	h: Html.H<Msg>,
	{ color, class: extra }: { readonly color: number; readonly class?: string }
) =>
	h.span
		.class(cn('size-2 shrink-0 rounded-full bg-(--calendar)', extra))
		.style(inColor(color))
		.attr('data-slot', 'calendar-dot');

export interface Moved {
	readonly id: string;
	readonly from: number;
	readonly to: number;
	readonly column: string;
}

export const HOW = 'calendar-how-to-move';

export interface EntryEvents<Msg> {
	readonly onOpen: (opened: { readonly id: string; readonly place: string }) => Msg;
	readonly onFocus?: (focused: { readonly id: string; readonly place: string }) => Msg;
	readonly onArrow?: (pressed: { readonly key: string }) => Msg;
	readonly current?: string | undefined;
	readonly opened?: string | undefined;
	readonly onMove?: (moved: Moved) => Msg;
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
	const { entry, place, now, current, opened, onOpen, onFocus, onArrow, onMove } = options;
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
		.attrs(
			onMove && entry.moves
				? {
						'aria-describedby': HOW,
						'data-moves': entry.moves,
						'data-entry': entry.id,
						'data-in': place,
						'data-from': String(entry.from),
						'data-to': String(entry.to),
						'data-title': entry.title,
						'data-place': entry.place
					}
				: {}
		)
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
