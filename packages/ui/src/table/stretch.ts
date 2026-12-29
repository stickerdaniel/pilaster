import { MOST_AT_A_TIME, type After } from '#repo/core/internal';
import { longestRun } from './longest-run.ts';

interface Row {
	readonly id: string;
}

export interface Answer<R extends Row> {
	readonly entries: readonly R[];
	readonly before?: string | null;
	readonly next: string | null;
}

export interface Shown<R extends Row> {
	readonly asks: readonly After[];
	readonly answers: ReadonlyArray<Answer<R>>;
	readonly parts: ReadonlyArray<readonly R[]>;
	readonly moved: ReadonlySet<string>;
	readonly total: number;
}

export interface Stretch<R extends Row> {
	readonly asks: readonly After[];
	readonly wants: number;
	readonly at: number;
	readonly shown: Shown<R> | null;
}

export interface InView {
	readonly first: number;
	readonly last: number;
	readonly still: boolean;
}

const MOST_PAGES = 4;
const NEAR = 40;
const AROUND = 44;

export const START = { asks: [null], wants: 1, at: 0, shown: null } as const;

export const rowsIn = <R extends Row>({ shown }: Stretch<R>) => shown?.parts.flat() ?? [];

export const countIn = <R extends Row>(stretch: Stretch<R>, total: number) => {
	const { at, shown } = stretch;
	if (!shown) return total;
	const end = at + rowsIn(stretch).length;
	return shown.answers.at(-1)?.next === null ? end : Math.max(total, end + 1);
};

const goesOn = <R extends Row>(
	[above, below]: readonly [Answer<R>, Answer<R>],
	[from, after]: readonly [After | undefined, After | undefined]
) => {
	if (after === above.next) return true;
	if (typeof from === 'object' && from && from.before === below.before) return true;
	const ids = above.entries.map(({ id }) => id);
	const at = ids.indexOf(below.entries[0]?.id ?? '');
	return at >= 0 && ids.slice(at).every((id, index) => id === below.entries[index]?.id);
};

const joined = <R extends Row>(answers: ReadonlyArray<Answer<R>>) => {
	const known = new Set<string>();
	return answers.map(({ entries }) =>
		entries.filter(({ id }) => {
			const isNew = !known.has(id);
			known.add(id);
			return isNew;
		})
	);
};

const placed = <R extends Row>(
	stretch: Stretch<R>,
	answers: ReadonlyArray<Answer<R>>,
	total: number
): Stretch<R> => {
	const { asks } = stretch;
	const parts = joined(answers);
	const rows = parts.flat();
	const held = new Map(rowsIn(stretch).map(({ id }, index) => [id, stretch.at + index]));
	const known = rows.flatMap(({ id }, index) => {
		const was = held.get(id);
		return was === undefined ? [] : [{ id, index, was }];
	});
	const run = longestRun(known.map(({ was }) => was)).flatMap((at) => known[at] ?? []);
	const kept = new Set(run.map(({ id }) => id));
	const [first] = run;
	const near = first ? first.was - first.index : stretch.at;
	const isLast = answers.at(-1)?.next === null;
	const at = isLast ? total - rows.length : Math.min(near, total - rows.length - 1);
	return {
		...stretch,
		wants: asks.length,
		at: answers[0]?.before ? Math.max(at, 1) : 0,
		shown: {
			asks,
			answers,
			parts,
			total,
			moved: new Set(known.flatMap(({ id }) => (kept.has(id) ? [] : [id])))
		}
	};
};

export const followed = <R extends Row>(
	stretch: Stretch<R>,
	answers: ReadonlyArray<Answer<R> | undefined>,
	{ total, last }: { readonly total: number; readonly last: string | null | undefined }
): Stretch<R> => {
	const { asks, wants, shown } = stretch;
	const all = answers.flatMap((answer) => answer ?? []);
	const [ask = null] = asks;
	const [first] = all;
	if (!first || all.length < asks.length) return stretch;
	const isSame = (answer: Answer<R>, index: number) => answer === shown?.answers[index];
	if (shown?.asks === asks && all.every(isSame))
		return shown.total === total ? stretch : placed(stretch, all, total);
	if (first.entries.length === 0 && ask !== null) {
		if (typeof ask === 'object') return START;
		return last === undefined || last === ask
			? stretch
			: { asks: [last], wants: 1, at: stretch.at, shown: null };
	}
	const held = shown?.asks[0] === ask ? shown.answers[0] : undefined;
	if (typeof ask === 'number' && held?.next && held.entries[0]?.id !== first.entries[0]?.id)
		return { ...stretch, asks: [{ before: held.next }], wants: wants + 1 };
	const end = all.findIndex((above, index) => {
		const below = all[index + 1];
		return !below || !goesOn([above, below], [asks[index], asks[index + 1]]);
	});
	const next = all[end]?.next ?? null;
	const read = asks.slice(0, end + 1);
	if (read.length < wants && next !== null) return { ...stretch, asks: [...read, next] };
	return read.length < asks.length
		? placed({ ...stretch, asks: read }, all.slice(0, end + 1), total)
		: placed(stretch, all, total);
};

const jump = (first: number, count: number): Stretch<never> => {
	const at = Math.max(Math.min(first - AROUND, count - MOST_AT_A_TIME), 0);
	return { asks: [at === 0 ? null : at], wants: 1, at, shown: null };
};

const withBelow = <R extends Row>(
	stretch: Stretch<R>,
	shown: Shown<R>,
	next: string,
	open: string | undefined
): Stretch<R> => {
	const asks = [...stretch.asks, next];
	const isKept = shown.parts[0]?.some(({ id }) => id === open) === true;
	const isFull = asks.length > MOST_PAGES && !!shown.answers[1]?.before && !isKept;
	return isFull
		? {
				asks: asks.slice(1),
				wants: MOST_PAGES,
				at: stretch.at + (shown.parts[0]?.length ?? 0),
				shown: {
					...shown,
					asks: shown.asks.slice(1),
					answers: shown.answers.slice(1),
					parts: shown.parts.slice(1)
				}
			}
		: { ...stretch, asks, wants: asks.length };
};

const withAbove = <R extends Row>(
	stretch: Stretch<R>,
	shown: Shown<R>,
	before: string,
	open: string | undefined
): Stretch<R> => {
	const least = shown.parts.findIndex((rows) => rows.some(({ id }) => id === open)) + 2;
	const asks = [{ before }, ...stretch.asks].slice(0, Math.max(MOST_PAGES, least));
	const kept = asks.length - 1;
	return {
		...stretch,
		asks,
		wants: asks.length,
		shown: {
			...shown,
			asks: shown.asks.slice(0, kept),
			answers: shown.answers.slice(0, kept),
			parts: shown.parts.slice(0, kept)
		}
	};
};

export const moved = <R extends Row>(
	stretch: Stretch<R>,
	{ first, last, still }: InView,
	total: number,
	open?: string
): Stretch<R> => {
	const { asks, at, shown } = stretch;
	const end = at + (shown ? rowsIn(stretch).length : MOST_AT_A_TIME);
	const isAway = last < at - MOST_AT_A_TIME || first >= end + MOST_AT_A_TIME;
	if (!shown || isAway)
		return still && (last < at || first >= end) ? jump(first, countIn(stretch, total)) : stretch;
	if (shown.asks !== asks) return stretch;
	const next = shown.answers.at(-1)?.next;
	const before = shown.answers[0]?.before;
	if (next && last >= end - NEAR) return withBelow(stretch, shown, next, open);
	return before && first < at + NEAR ? withAbove(stretch, shown, before, open) : stretch;
};
