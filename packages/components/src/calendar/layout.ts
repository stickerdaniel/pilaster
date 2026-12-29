import { daysAfter, instantOf, wallAt } from './days.ts';

const WHOLE_DAY = 1440;
const HOURS_24 = 86_400_000;
const LEAST = 20;
const LATER = 30;
const UNDER = 1.7;

export interface Span {
	readonly id: string;
	readonly from: number;
	readonly to: number;
}

type Cut = 'start' | 'end';

export interface Block<S extends Span> {
	readonly span: S;
	readonly top: number;
	readonly bottom: number;
	readonly cut: Cut | undefined;
	readonly lane: number;
	readonly left: number;
	readonly width: number;
	readonly seen: number;
}

export interface Bar<S extends Span> {
	readonly span: S;
	readonly first: number;
	readonly last: number;
	readonly lane: number;
}

const byId = (one: Span, other: Span) => (one.id < other.id ? -1 : 1);

export const lastDayOf = ({ from, to }: Omit<Span, 'id'>) => wallAt(Math.max(from, to - 1)).day;

export const coversDay = ({ from, to }: Omit<Span, 'id'>) => {
	if (to - from >= HOURS_24) return true;
	const { day } = wallAt(from);
	const whole = from <= instantOf(day) ? day : daysAfter(day, 1);
	return instantOf(daysAfter(whole, 1)) <= to;
};

const onDay = <S extends Span>(span: S, day: string) => {
	const [first, last] = [wallAt(span.from), lastDayOf(span)];
	if (day < first.day || day > last) return [];
	const [opens, closes] = [first.day === day, last === day];
	const end = wallAt(span.to);
	const from = opens ? first.minute : 0;
	const top = Math.min(from, WHOLE_DAY - LEAST);
	const until = closes && end.day === day ? end.minute : WHOLE_DAY;
	const cut: Cut | undefined = opens ? (closes ? undefined : 'end') : 'start';
	return [{ span, top, bottom: Math.max(until, top + LEAST), cut }];
};

export const blocksOn = <S extends Span>(
	day: string,
	spans: readonly S[]
): ReadonlyArray<Block<S>> => {
	const pieces = spans
		.filter((span) => !coversDay(span))
		.flatMap((span) => onDay(span, day))
		.sort((a, b) => a.top - b.top || b.bottom - a.bottom || byId(a.span, b.span));
	const groups: Array<typeof pieces> = [];
	let until = -1;
	for (const piece of pieces) {
		const last = groups.at(-1);
		if (last && piece.top < until) last.push(piece);
		else groups.push([piece]);
		until = Math.max(until, piece.bottom);
	}
	return groups.flatMap((group) => {
		const ends: number[] = [];
		const placed = group.map((piece) => {
			const free = ends.findIndex((end) => end <= piece.top);
			const lane = free < 0 ? ends.length : free;
			ends[lane] = piece.bottom;
			return { ...piece, lane };
		});
		const lanes = ends.length;
		return placed.map((piece) => {
			const beside = placed.filter(
				({ lane, top, bottom }) => lane > piece.lane && top < piece.bottom && bottom > piece.top
			);
			const next = Math.min(lanes, ...beside.map(({ lane }) => lane));
			const isUnder =
				beside.length > 0 &&
				beside.every(({ lane, top }) => lane !== next || top >= piece.top + LATER);
			const share = (next - piece.lane) / lanes;
			const left = piece.lane / lanes;
			const width = Math.min(1 - left, share * (isUnder ? UNDER : 1));
			return { ...piece, left, width, seen: Math.min(width, share) };
		});
	});
};

export const barsIn = <S extends Span>(
	days: readonly string[],
	spans: readonly S[]
): ReadonlyArray<Bar<S>> => {
	const [start = '', end = ''] = [days[0], days.at(-1)];
	const ends: number[] = [];
	return spans
		.filter(coversDay)
		.flatMap((span) => {
			const [from, to] = [wallAt(span.from).day, lastDayOf(span)];
			if (to < start || from > end) return [];
			const first = from <= start ? 0 : days.indexOf(from);
			const last = to >= end ? days.length - 1 : days.indexOf(to);
			return [{ span, first, last }];
		})
		.sort((a, b) => a.first - b.first || b.last - a.last || byId(a.span, b.span))
		.map((bar) => {
			const free = ends.findIndex((taken) => taken < bar.first);
			const lane = free < 0 ? ends.length : free;
			ends[lane] = bar.last;
			return { ...bar, lane };
		});
};

export const linesOn = <S extends Span>(day: string, spans: readonly S[]) =>
	spans
		.filter((span) => !coversDay(span) && wallAt(span.from).day === day)
		.sort((a, b) => a.from - b.from || a.to - b.to || byId(a, b));

export interface MonthDay<S extends Span> {
	readonly day: string;
	readonly spans: readonly S[];
	readonly reserved: number;
	readonly more: number;
}

export const weekOfMonth = <S extends Span>(
	days: readonly string[],
	spans: readonly S[],
	lines: number
): { readonly bars: ReadonlyArray<Bar<S>>; readonly days: ReadonlyArray<MonthDay<S>> } => {
	const every = barsIn(days, spans);
	const over = (bars: ReadonlyArray<Bar<S>>, index: number) =>
		bars.filter(({ first, last }) => first <= index && index <= last);
	const rowsOf = (bars: ReadonlyArray<Bar<S>>) => Math.max(0, ...bars.map(({ lane }) => lane + 1));
	const lists = days.map((day) => linesOn(day, spans));
	const isFull = lists.map((list, index) => rowsOf(over(every, index)) + list.length > lines);
	const bars = every.filter(
		({ lane, first, last }) =>
			lane < lines - 1 || (lane < lines && !isFull.slice(first, last + 1).includes(true))
	);
	return {
		bars,
		days: days.map((day, index) => {
			const list = lists[index] ?? [];
			const reserved = rowsOf(over(bars, index));
			const hidden = over(every, index).length - over(bars, index).length;
			const fits = hidden === 0 && reserved + list.length <= lines;
			const shown = fits ? list : list.slice(0, Math.max(0, lines - reserved - 1));
			return { day, spans: shown, reserved, more: hidden + list.length - shown.length };
		})
	};
};

export interface Spot {
	readonly id: string;
	readonly column: number;
	readonly at: number;
}

export const spotAfter = <Each extends Spot>(
	spots: readonly Each[],
	current: Each,
	key: string
): Each | undefined => {
	const sorted = spots.toSorted((a, b) => a.column - b.column || a.at - b.at);
	const index = sorted.indexOf(current);
	if (key === 'ArrowDown') return sorted[index + 1];
	if (key === 'ArrowUp') return sorted[index - 1];
	const isBefore = key === 'ArrowLeft';
	const others = sorted.filter(({ column }) =>
		isBefore ? column < current.column : column > current.column
	);
	const next = (isBefore ? others.at(-1) : others[0])?.column;
	return others
		.filter(({ column }) => column === next)
		.reduce<Each | undefined>(
			(nearest, each) =>
				nearest && Math.abs(nearest.at - current.at) <= Math.abs(each.at - current.at)
					? nearest
					: each,
			undefined
		);
};
