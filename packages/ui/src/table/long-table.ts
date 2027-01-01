import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import { Component, Mount, UiSchema, View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { VirtualList } from 'effect/ui/kit';
import { buttonClass, EllipsisVerticalIcon, Icon } from '#repo/components/internal';
import { ALL_ROWS } from '#repo/core/internal';
import { readAt } from '../action/changes.ts';
import { listening } from '../focus.ts';
import type { Edits } from '../cells/acts.ts';
import type { AnyRow, Kit } from '../pages/kit.ts';
import type { Long } from './late-long.ts';
import { ROW_LINK } from './row-links.ts';
import { countIn, followed, moved, rowsIn, START, type Answer, type InView } from './stretch.ts';

export interface Row extends AnyRow {
	readonly id: string;
	readonly readAt: number;
}

interface Read extends Omit<Answer<AnyRow & { readonly id: string }>, 'entries'> {
	readonly entries: readonly AnyRow[];
	readonly previous: string | null;
	readonly places: boolean;
	readonly behindSince?: number | undefined;
}

type Result = AsyncResult.AsyncResult<Read, { readonly _tag: string }>;

const ROW_PX = 49;
const HEAD_PX = 41;
const TELL_EVERY = 100;
const LEAP = 30;
const TABLE = '[data-slot=table-container]';
const BLANK = Array.from({ length: ALL_ROWS + 1 }, (_, index) => `#${index}`);

const lastOf = <Args extends readonly unknown[], A>(make: (...args: Args) => A) => {
	let last: { readonly args: Args; readonly made: A } | undefined;
	return (...args: Args) => {
		const isSame =
			args.length === last?.args.length && args.every((arg, index) => arg === last?.args[index]);
		if (!last || !isSame) last = { args, made: make(...args) };
		return last.made;
	};
};

const answers = new WeakMap<Result, Answer<Row>>();

const answerIn = (result: Result): Answer<Row> | undefined => {
	if (!AsyncResult.isSuccess(result) || result.waiting) return undefined;
	const known = answers.get(result);
	if (known) return known;
	const { value } = result;
	const answer = {
		...value,
		entries: value.entries.map((row) => ({ ...row, id: row.record.id, readAt: readAt(result) }))
	};
	answers.set(result, answer);
	return answer;
};

const longNow = lastOf(
	(
		kept: Long | null,
		under: string,
		total: number,
		last: string | null | undefined,
		...results: readonly Result[]
	): Long => {
		const isRefused = results.some((result) =>
			Option.exists(AsyncResult.error(result), ({ _tag }) => _tag === 'CursorRefused')
		);
		const long = kept?.under === under && !isRefused ? kept : { ...START, under };
		const next = followed(long, results.map(answerIn), { total, last });
		return next === long ? long : { ...next, under };
	}
);

const longPage = lastOf((long: Long, isRead: boolean, behindSince: number | undefined): Result => {
	if (!long.shown) return AsyncResult.initial(true);
	const entries = rowsIn(long);
	return AsyncResult.success(
		{ entries, previous: null, next: null, places: true, behindSince },
		{ timestamp: Math.min(...entries.map(({ readAt }) => readAt)), waiting: !isRead }
	);
});

interface Queried {
	readonly page: Result;
	readonly neighbours: ReadonlyArray<{ readonly result: Result }>;
	readonly total: AsyncResult.AsyncResult<{ readonly count: number }, unknown>;
	readonly lastPage: AsyncResult.AsyncResult<{ readonly cursor: string | null }, unknown>;
	readonly long?: Long;
}

const valueOf = <A, E>(result: AsyncResult.AsyncResult<A, E>) =>
	Option.getOrUndefined(AsyncResult.value(result));

export const longRows = <Q extends Queried>(under: string, kept: Long | null, queries: Q) => {
	const { page, neighbours, total, lastPage }: Queried = queries;
	const chain = kept?.under === under ? kept : null;
	const results = chain ? neighbours.map(({ result }) => result) : [page];
	const count = valueOf(total)?.count ?? Infinity;
	if (count > ALL_ROWS || !(kept ?? valueOf(page)?.places)) return undefined;
	const long = longNow(chain, under, count, valueOf(lastPage)?.cursor, ...results);
	const isRead =
		long === kept && results.every((result) => AsyncResult.isSuccess(result) && !result.waiting);
	const behind = results.flatMap((result) => valueOf(result)?.behindSince ?? []);
	return {
		total: total as Q['total'],
		lastPage: lastPage as Q['lastPage'],
		page: longPage(long, isRead, behind.toSorted((a, b) => a - b)[0]) as Q['page'],
		neighbours: [],
		long,
		follows:
			long === kept
				? undefined
				: JSON.stringify([
						long.asks,
						long.shown?.total,
						...neighbours.map(({ result }) => readAt(result))
					])
	};
};

const hasRow = (long: Long, id: string) => rowsIn(long).some((row) => row.id === id);

const movedTo = (long: Long, view: InView, total: number, open?: string): Long => {
	const next = moved(long, view, total, open);
	return next === long ? long : { ...next, under: long.under };
};

export const longMoved = <
	Model extends { readonly long: Long | null; readonly edits: Edits | null }
>(
	model: Model,
	{ long, total }: Pick<Queried, 'long' | 'total'>,
	view: InView | null
): Model => {
	if (!long) return model;
	const { edits } = model;
	const open = edits?.open;
	const next = view ? movedTo(long, view, valueOf(total)?.count ?? 0, open?.id) : long;
	if (open && !open.phone && hasRow(long, open.id) && !hasRow(next, open.id))
		return { ...model, edits: { ...edits, open: { ...open, leaves: true } } };
	return next === model.long ? model : { ...model, long: next };
};

const tableOf = (element: Element) => element.closest(`:has(${TABLE})`)?.querySelector(TABLE);

const viewOf = (box: Element, still: boolean): InView => ({
	first: Math.floor(box.scrollTop / ROW_PX),
	last: Math.ceil((box.scrollTop + box.clientHeight - HEAD_PX) / ROW_PX) - 1,
	still
});

const NOWHERE: InView = { first: 0, last: 0, still: false };

const TellView = Mount.make(
	'TellView',
	{ args: { still: Schema.Boolean } },
	(marker: HTMLElement, { still }) =>
		Effect.sync(() => {
			const box = tableOf(marker);
			return box ? viewOf(box, still) : NOWHERE;
		})
);

const Rows = Schema.Struct({ first: Schema.Int, last: Schema.Int });

const WatchView = Mount.makeStream('WatchView', {}, (marker: HTMLElement) => {
	const box = tableOf(marker);
	if (!box) return Stream.empty;
	let isTold = false;
	return Stream.callback<void>(
		(queue) =>
			Effect.map(listening, ({ signal }) => {
				const moves = () => Queue.offerUnsafe(queue, undefined);
				box.addEventListener('scroll', moves, { signal });
				const resized = new ResizeObserver(moves);
				for (const each of [box, ...box.children]) resized.observe(each);
				signal.addEventListener('abort', () => resized.disconnect());
			}),
		{ bufferSize: 1, strategy: 'sliding' }
	).pipe(
		Stream.mapEffect(() => (isTold ? Effect.sleep(TELL_EVERY) : Effect.void)),
		Stream.map(() => {
			isTold = true;
			return {
				first: Math.round(box.scrollTop / ROW_PX) + 1,
				last: Math.round((box.scrollTop + box.clientHeight - HEAD_PX) / ROW_PX)
			};
		}),
		Stream.changesWith((one, other) => one.first === other.first && one.last === other.last)
	);
});

const InViewMessage = UiSchema.TaggedEnum({ Saw: { rows: Rows } });

export const RowsInView = Html.component({
	name: 'RowsInView',
	props: Schema.Struct({ count: Schema.Int }),
	model: Schema.Struct({ rows: Schema.NullOr(Rows) }),
	message: InViewMessage,
	restore: false
}).make({
	init: () => ({ rows: null }),
	update: { Saw: ($, { rows }) => $.evolve({ rows: () => rows }) },
	view: (h, { rows }) => {
		const { count } = h.props;
		const text = (place: number) => Math.min(place, count).toLocaleString('en');
		return h.div
			.class('contents')
			.onMount(WatchView().pipe(Mount.map((rows) => InViewMessage.Saw({ rows }))))
			.children(
				rows && count > 0 ? `Rows ${text(rows.first)} to ${text(rows.last)} of ${text(count)}` : ''
			);
	}
});

const STEPS: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1 };

const ReachRows = Mount.make('ReachRows', {}, (marker: HTMLElement) =>
	Effect.gen(function* () {
		const { signal } = yield* listening;
		const frame = marker.parentElement ?? marker;
		const box = frame.querySelector<HTMLElement>(TABLE);
		const body = box?.querySelector('tbody');
		const isGrid = box?.querySelector('[role=grid]') !== null;
		if (!box || !body) return Component.noop;
		const rowAt = (index: number) =>
			body.querySelector(`[data-index="${index}"]:not([aria-hidden])`);
		let sought:
			| {
					readonly row: number;
					readonly column: number;
					readonly tag: string | undefined;
					readonly steps: number;
			  }
			| undefined;
		let left: EventTarget | null = null;
		const forget = () => {
			sought = undefined;
			filled.disconnect();
		};
		const reach = () => {
			if (!sought) return;
			const { row, column, tag, steps } = sought;
			const cell = rowAt(row)?.children[column];
			const found = tag ? cell?.querySelector(`${tag}:not(:disabled)`) : cell;
			if (!(found instanceof HTMLElement)) return;
			found.focus();
			left = found;
			const step = Math.sign(steps);
			if (step === 0) return forget();
			seek({ row: row + step, column, tag, steps: steps - step });
		};
		const seek = (next: typeof sought) => {
			sought = next;
			filled.observe(body, { childList: true, subtree: true });
			reach();
		};
		const filled = new MutationObserver(reach);
		signal.addEventListener('abort', forget);
		box.addEventListener('wheel', forget, { signal, passive: true });
		box.addEventListener('pointerdown', forget, { signal });
		frame.addEventListener(
			'focusin',
			({ target }) => target !== left && target !== body && forget(),
			{ signal }
		);
		frame.addEventListener(
			'keydown',
			(event) => {
				const { target, key, ctrlKey, metaKey, altKey, shiftKey } = event;
				if (event.defaultPrevented || ctrlKey || metaKey || altKey || shiftKey) return;
				const step = STEPS[key];
				const last = Number(box.querySelector('table')?.ariaRowCount) - 2;
				if (step && sought) {
					event.preventDefault();
					const steps = Math.min(Math.max(sought.steps + step, -sought.row), last - sought.row);
					sought = { ...sought, steps };
					return;
				}
				if (!(target instanceof HTMLElement) || !target.matches('a, button, td')) return;
				const cell = target.closest('td');
				const row = cell?.closest<HTMLElement>('[data-index]');
				const isCell = target === cell || target.matches(`[${ROW_LINK}]`);
				const next = Number(row?.dataset['index']) + (step ?? 0);
				const isLeft = step ? isGrid && isCell && rowAt(next) : key !== 'Home' && key !== 'End';
				if (!row || isLeft) return;
				event.preventDefault();
				const to = step ? next : key === 'Home' ? 0 : last;
				left = target;
				if (!step) box.scrollTop = key === 'Home' ? 0 : box.scrollHeight;
				seek({
					row: Math.min(Math.max(to, 0), last),
					column: [...row.children].findIndex((each) => each === cell),
					tag: target === cell ? undefined : target.tagName,
					steps: 0
				});
				if (!step && sought) {
					left = box;
					box.focus({ preventScroll: true });
				}
			},
			{ signal }
		);
		return Component.noop;
	})
);

type Table<Msg> = ReturnType<Html.H<Msg>['table']['class']>;
type Body<Msg> = ReturnType<Html.H<Msg>['tbody']['class']>;
type Tr<Msg> = ReturnType<Html.H<Msg>['tr']['class']>;

export interface Drawing<Msg, R, Shown> {
	readonly head: View.Content<Msg, R>;
	readonly table: Table<Msg>;
	readonly body: Body<Msg>;
	readonly row: (
		row: Shown,
		index: number,
		place: (tr: Tr<Msg>) => Tr<Msg>,
		menu: View.Content<Msg> | undefined
	) => View.Content<Msg, R>;
	readonly blank: (index: number, place: (tr: Tr<Msg>) => Tr<Msg>) => View.Content<Msg, R>;
}

interface Drawn {
	readonly from: readonly unknown[];
	readonly isComplete: boolean;
	readonly node: unknown;
}

const menuToCome = <Msg>(h: Html.H<Msg>) =>
	h.button
		.class(buttonClass({ variant: 'ghost', size: 'icon-sm' }))
		.attrs({ type: 'button', disabled: '', 'aria-hidden': 'true' })
		.children(Icon(h, EllipsisVerticalIcon));

interface Sought {
	readonly index: number;
	readonly turn: string;
	readonly isOpen: boolean;
}

const longListOf = () => {
	let drawn = new Map<string, Drawn>();
	let seen = 0;
	const keysOf = lastOf(
		(
			rows: ReadonlyArray<{ readonly id: string }>,
			moved: ReadonlySet<string> | undefined,
			at: number,
			count: number
		) => [
			...BLANK.slice(0, at),
			...rows.map(({ id }) => (moved?.has(id) ? `${id} moved` : id)),
			...BLANK.slice(at + rows.length, count)
		]
	);

	return <Msg, R, Shown extends { readonly id: string }>(
		h: Html.H<Msg>,
		{
			long,
			total,
			edits,
			editors,
			from,
			onView
		}: {
			readonly long: Long;
			readonly total: number;
			readonly edits: Edits | null;
			readonly editors:
				| {
						readonly rows: readonly unknown[];
						readonly sought: Sought | undefined;
						readonly holds: boolean;
				  }
				| undefined;
			readonly from: readonly unknown[];
			readonly onView: (view: InView) => Msg;
		},
		rows: readonly Shown[],
		draw: Drawing<Msg, R, Shown>
	): { readonly content: View.Content<Msg, R>; readonly foot: View.Content<Msg> } => {
		const { at, shown } = long;
		const { sought, holds = false } = editors ?? {};
		const isOpen = !!edits?.open;
		const drawnFrom = [...from, edits, isOpen && editors?.rows];
		const all = countIn(long, total);
		const count = all + (shown ? rows.length - rowsIn(long).length : 0);
		const nodeOf = (
			key: string,
			from: readonly unknown[],
			isScrolling: boolean,
			make: (isComplete: boolean) => View.Content<Msg, R>
		) => {
			const known = drawn.get(key);
			const isComplete = !isScrolling || known?.isComplete === true;
			if (
				known?.isComplete === isComplete &&
				from.length === known.from.length &&
				from.every((each, index) => each === known.from[index])
			)
				return [key, known] as const;
			return [key, { from, isComplete, node: View.toNode(make(isComplete)) }] as const;
		};
		const head = View.toNode(draw.head);
		const content = VirtualList(h, {
			key: 'long',
			props: {
				keys: keysOf(rows, holds ? undefined : shown?.moved, at, count),
				itemSize: ROW_PX,
				measure: false,
				initialCount: 12,
				overscan: 1,
				firstPosition: 2,
				setSize: count + 1,
				scrollContainer: { selector: TABLE },
				...(sought && {
					scrollTo: {
						target: { _tag: 'Index', index: sought.index } as const,
						align: sought.isOpen ? ('nearest' as const) : ('center' as const),
						id: sought.turn
					}
				})
			},
			onEmit: {
				Scrolled: ({ first, last, scrolling }) => {
					const isDragged = scrolling && Math.abs(first - seen) > LEAP;
					seen = first;
					if (isDragged) return undefined;
					const view = { first, last, still: !scrolling };
					return movedTo(long, view, total) === long ? undefined : onView(view);
				}
			},
			view: (list) => {
				const nodes = list.items.map((index) => {
					const place = (tr: Tr<Msg>) => list.item({ element: tr, index }) as Tr<Msg>;
					const row = rows[index - at];
					return row && shown
						? nodeOf(row.id, [index, row, ...drawnFrom], list.scrolling, (isComplete) =>
								draw.row(row, index, place, isComplete ? undefined : menuToCome(h))
							)
						: nodeOf(`#${index}`, [index], false, () => draw.blank(index, place));
				});
				drawn = new Map(nodes);
				return (list.table(draw.table) as Table<Msg>).children(
					head,
					(list.list(draw.body) as Body<Msg>).children(
						nodes.map(([, { node }]) => node as View.Node<Msg, R>)
					)
				);
			}
		});
		return {
			content: h.div
				.key('long')
				.class('contents')
				.children(
					content,
					h.span.key('keys').attr('hidden', '').onMount(ReachRows()),
					shown &&
						h.span
							.attr('hidden', '')
							.key(`view ${at} ${isOpen} ${JSON.stringify(shown.asks)}`)
							.onMount(TellView({ still: holds && !isOpen }).pipe(Mount.map(onView)))
				) as View.Content<Msg, R>,
			foot: RowsInView(h, { key: 'in view', props: { count: all } })
		};
	};
};

const lists = new WeakMap<Kit, ReturnType<typeof longListOf>>();

export const longListFor = (kit: Kit) => {
	const list = lists.get(kit) ?? longListOf();
	lists.set(kit, list);
	return list;
};
