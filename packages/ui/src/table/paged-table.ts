import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import type { View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	ArrowDownIcon,
	ArrowUpDownIcon,
	ArrowUpIcon,
	Button,
	ChevronLeftIcon,
	ChevronRightIcon,
	ChevronsLeftIcon,
	ChevronsRightIcon,
	CircleAlertIcon,
	cn,
	Icon,
	Input,
	RevealClippedText,
	SearchIcon,
	Select,
	Skeleton,
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
	TickBox
} from '#repo/components/internal';
import { readAt } from '../action/changes.ts';
import { sizeItems, type Offered } from './late-long.ts';
import type { OrderDrawing } from './ordered-rows.ts';
import type { Drawing } from './long-table.ts';
import { ROW_ACTIONS, ROW_LINK } from './row-links.ts';

export interface Editors<Msg, R> {
	readonly cell: (
		td: ReturnType<Html.H<Msg>['td']['key']>,
		shown: { readonly id: string; readonly field: string; readonly content: View.Content<Msg> }
	) => View.Content<Msg, R>;
	readonly rowClass: (id: string) => string;
	readonly inFrame: View.Children<Msg, R>;
	readonly foot: false | View.Content<Msg>;
}

export interface Column<Row, Field extends string> {
	readonly id: string;
	readonly title: string;
	readonly width: number;
	readonly align?: 'end' | undefined;
	readonly sort?: Field;
	readonly again?: string;
	readonly skeleton: <Msg>(h: Html.H<Msg>, share: string) => View.Content<Msg>;
	readonly cell: <Msg>(h: Html.H<Msg>, row: Row, now: number) => View.Content<Msg>;
}

const AT_END = 'pr-4 text-right';
const ROOM = '[--pencil:0px] max-md:[--pencil:32px] pointer-coarse:[--pencil:32px]';

export interface Page<Row> {
	readonly entries: readonly Row[];
	readonly previous: string | null;
	readonly next: string | null;
}

export const Position = Schema.Struct({
	page: Schema.Int,
	cursor: Schema.NullOr(Schema.String)
});
export type Position = typeof Position.Type;

export type Sort<Field extends string> = `${Field}.${'asc' | 'desc'}`;

export const RowLink = Html.ref('RowLink', 'a');

export const rowLink = ({ other }: { readonly other: string }, { id }: { readonly id: string }) =>
	`${other} ${id}`;

export const FIRST_PAGE: Position = { page: 1, cursor: null };

export const pageBefore = <Row>({ page }: Position, { previous }: Page<Row>): Position =>
	page <= 2 || previous === null ? FIRST_PAGE : { page: page - 1, cursor: previous };

const TEXT_SHARES = ['52%', '41%', '58%', '46%', '55%', '43%', '50%'];

const shareOf = (row: number, column: number) =>
	TEXT_SHARES[(row + column * 3) % TEXT_SHARES.length] ?? '50%';

const SORT_ICONS = {
	ascending: ArrowUpIcon,
	descending: ArrowDownIcon,
	none: ArrowUpDownIcon
};

const ROW = 'h-12.25';
const ROW_PX = 49;
const HEAD_PX = 41;
const ACTIONS_PX = 52;
const TICKS_PX = 40;
const ORDER_PX = 40;
const EDGES_PX = 17;
const SIDEWAYS = 'clamp(0px, (var(--needs) - 100cqw) * 9999, var(--scrollbar-w))';

export const widthOf = (
	columns: ReadonlyArray<{ readonly width: number }>,
	{
		actions,
		ticks,
		order = false
	}: { readonly actions: boolean; readonly ticks: boolean; readonly order?: boolean }
) =>
	columns.reduce(
		(sum, { width }) => sum + width,
		EDGES_PX + (actions ? ACTIONS_PX : 0) + (ticks ? TICKS_PX : 0) + (order ? ORDER_PX : 0)
	);

export interface Selecting<Msg, Row> {
	readonly state: 'none' | 'some' | 'ticked';
	readonly text: View.Children<Msg, never>[number];
	readonly isTicked: (row: Row) => boolean | undefined;
	readonly nameOf: (row: Row) => string;
	readonly onRow: (row: Row, range: boolean) => Msg;
	readonly onAll: Msg;
}

export interface LongList<Msg, Row> {
	readonly offered: Offered;
	readonly size: number;
	readonly draw:
		| undefined
		| ((
				rows: readonly Row[],
				drawing: Drawing<Msg, unknown, Row>
		  ) =>
				| { readonly content: View.Content<Msg, unknown>; readonly foot: View.Content<Msg> }
				| undefined);
}

export interface OwnOrder<Msg, Row, Field extends string> {
	readonly sort: Field;
	readonly draw:
		undefined | ((drawing: OrderDrawing<Msg, unknown, Row>) => View.Content<Msg, unknown>);
}

export const PagedTable = <
	Msg,
	Row extends { readonly id: string; readonly readAt?: number },
	Field extends string,
	R = never,
	Needs = never,
	Beside = never,
	Filtering = never
>(
	h: Html.H<Msg>,
	options: {
		readonly noun: { readonly one: string; readonly other: string };
		readonly columns: ReadonlyArray<Column<Row, Field>>;
		readonly start: ReadonlyArray<{ readonly id: string; readonly width: number }>;
		readonly page: AsyncResult.AsyncResult<Page<Row>, unknown>;
		readonly position: Position;
		readonly pageSize: number;
		readonly pageSizes: readonly number[];
		readonly long?: LongList<Msg, Row> | undefined;
		readonly order?: OwnOrder<Msg, Row, Field> | undefined;
		readonly search: string | undefined;
		readonly sort: Sort<Field>;
		readonly defaultSort: Sort<Field>;
		readonly total: Option.Option<number>;
		readonly expectedTotal: Option.Option<number>;
		readonly lastCursor: Option.Option<string | null>;
		readonly filters: View.Children<Msg, Filtering>[number];
		readonly narrowed: boolean;
		readonly searches: string;
		readonly notice: string;
		readonly note?: View.Children<Msg, never>[number];
		readonly failure?: View.Children<Msg, never>[number];
		readonly empty: View.Children<Msg, never>[number];
		readonly href: (row: Row) => string | undefined;
		readonly toolbar: View.Children<Msg, never>;
		readonly actions: false | ((row: Row, index: number) => View.Children<Msg, Needs>[number]);
		readonly selecting: Selecting<Msg, Row> | undefined;
		readonly onAgain: (resource: string) => Msg;
		readonly onSearch: (text: string) => Msg;
		readonly onSort: (sort: Sort<Field>) => Msg;
		readonly onPageSize: (size: number) => Msg;
		readonly onMove: (position: Position) => Msg;
		readonly within: boolean;
		readonly beside?: false | { readonly content: View.Children<Msg, Beside>[number] };
		readonly editors?: Editors<Msg, R> | undefined;
		readonly pencils:
			| false
			| {
					readonly areShown: boolean;
					readonly of: (field: string) => false | View.Content<Msg>;
			  };
	}
) => {
	const { columns, start, position, pageSize, total, actions, within, selecting, editors, order } =
		options;
	const { one, other } = options.noun;
	const loaded = Option.getOrUndefined(AsyncResult.value(options.page));
	const loading = AsyncResult.isInitial(options.page);
	const now = readAt(options.page);
	const count = loaded?.entries.length ?? 0;
	const endsEarly = within && count > 0 && count < pageSize;
	const skeletonRows = Option.match(options.expectedTotal, {
		onNone: () => pageSize,
		onSome: (count) => Math.min(Math.max(count - (position.page - 1) * pageSize, 0), pageSize)
	});
	const pageCount = Option.map(total, (count) =>
		Math.max(position.page, Math.ceil(count / pageSize))
	);

	const listed = Option.getOrElse(total, () => count);
	const pressedAll = (pressed: Html.Events['keydown']) => {
		const isAll = pressed.key.toLowerCase() === 'a' && (pressed.ctrl || pressed.meta);
		return isAll && !pressed.shift && !pressed.alt && listed > 0 ? selecting?.onAll : undefined;
	};

	const width = columns.length + [actions, selecting, order].filter(Boolean).length;
	const needed =
		widthOf(start, { actions: !!actions, ticks: !!selecting, order: !!order }) - EDGES_PX;
	const spread = (px: number) => `max(${px}px, ${((px / needed) * 100).toFixed(3)}cqw)`;
	const hasPencil = ({ id, align }: Column<Row, Field>) =>
		align && options.pencils && options.pencils.of(id) !== false;
	const roomFor = (column: Column<Row, Field>, width: string) =>
		hasPencil(column) ? `calc(${width} + var(--pencil))` : width;
	const widths = columns.map((column) =>
		roomFor(
			column,
			start.some(({ id }) => column.id === id) ? spread(column.width) : `${column.width}px`
		)
	);
	const least = [
		order ? spread(ORDER_PX) : '0px',
		selecting ? spread(TICKS_PX) : '0px',
		...widths,
		`${actions ? ACTIONS_PX : 0}px`
	].join(' + ');

	const directionOf = (sort: Field) =>
		options.sort === `${sort}.asc`
			? 'ascending'
			: options.sort === `${sort}.desc`
				? 'descending'
				: 'none';

	const header = (column: Column<Row, Field>, index: number): View.Content<Msg> => {
		const atEnd = column.align === 'end';
		const head = TableHead(h, { class: atEnd && !column.again ? AT_END : '' })
			.key(column.id)
			.style({
				width: widths[index],
				minWidth: roomFor(column, `${column.width}px`)
			});
		const { sort, again } = column;
		if (again !== undefined)
			return head.children(
				h.span.class('sr-only').children(column.title),
				h.div
					.class('flex items-center gap-1.5 text-destructive-text')
					.attrs({ role: 'status', title: column.title })
					.children(
						Icon(h, CircleAlertIcon, 'size-4 shrink-0'),
						'Did not arrive',
						Button(h, {
							variant: 'ghost',
							size: 'sm',
							class: 'px-2 text-foreground',
							onPress: options.onAgain(again)
						}).children('Try again')
					)
			);
		const { pencils } = options;
		const pencil = pencils && pencils.of(column.id);
		const beside = (...content: View.Children<Msg, never>) =>
			pencil
				? h.div
						.class(atEnd ? 'flex items-center justify-end' : 'flex items-center')
						.children(...(atEnd ? [pencil, ...content] : [...content, pencil]))
				: content;
		const named = pencil && pencils.areShown ? head.attr('aria-label', column.title) : head;
		if (!sort) return named.children(beside(column.title));
		const direction = directionOf(sort);
		const next = {
			none: `${sort}.asc`,
			ascending: `${sort}.desc`,
			descending: options.defaultSort === `${sort}.desc` ? `${sort}.asc` : options.defaultSort
		};
		return named.attr('aria-sort', direction).children(
			beside(
				Button(h, {
					variant: 'ghost',
					size: 'sm',
					class: atEnd ? '-mr-2.75' : '-ml-2.75',
					onPress: options.onSort(next[direction] as Sort<Field>)
				}).children(
					atEnd && Icon(h, SORT_ICONS[direction], 'mr-2'),
					column.title,
					!atEnd && Icon(h, SORT_ICONS[direction], 'ml-2')
				)
			)
		);
	};

	const message = (text: View.Children<Msg, never>[number], tone: string) =>
		TableRow(h, { class: 'hover:bg-transparent' })
			.key('message')
			.children(
				TableCell(h, { class: `p-0 ${within ? 'h-[calc(var(--box)-3.75rem)]' : 'h-24'} ${tone}` })
					.attr('colspan', String(width))
					.children(
						h.div
							.class('sticky left-0 w-[100cqw] px-2 text-center whitespace-normal')
							.children(text)
					)
			);

	type Tr = ReturnType<typeof TableRow<Msg>>;
	const asItIs = (tr: Tr) => tr;

	const blank = (row: number, place = asItIs) =>
		place(TableRow(h, { class: ROW }))
			.key(`skeleton-${row}`)
			.attr('aria-hidden', 'true')
			.children(
				order && TableCell(h),
				selecting && TableCell(h, { class: 'pl-3' }).children(Skeleton(h, { class: 'size-4' })),
				columns.map((column, index) =>
					TableCell(h, { class: column.align && `${AT_END} *:ml-auto *:justify-end` })
						.key(column.id)
						.children(column.skeleton(h, shareOf(row, index)))
				),
				actions && TableCell(h).children(Skeleton(h, { class: 'ml-auto size-8' }))
			);

	const drawnRow = (
		row: Row,
		position: number,
		place = asItIs,
		menu?: View.Content<Msg>,
		handle?: View.Content<Msg>
	): View.Content<Msg, R | Needs> => {
		const isTicked = selecting?.isTicked(row);
		const href = options.href(row);
		return place(
			TableRow(h, {
				class: cn(
					ROW,
					'has-data-popup-open:bg-muted/50',
					href !== undefined && 'cursor-pointer',
					isTicked && 'bg-muted/50',
					editors?.rowClass(row.id),
					handle && 'data-raised:bg-background! data-dragging:z-20'
				)
			})
		)
			.key(row.id)
			.attr('aria-selected', isTicked === undefined ? undefined : isTicked ? 'true' : 'false')
			.children(
				order &&
					TableCell(h, { class: 'py-0 pr-0 pl-1' })
						.key('order')
						.attr(ROW_ACTIONS, '')
						.children(handle),
				selecting &&
					TableCell(h, { class: 'pl-3' })
						.attr(ROW_ACTIONS, '')
						.children(
							isTicked !== undefined &&
								TickBox(h, {
									key: `tick ${row.id}`,
									label: `Select ${selecting.nameOf(row)}`,
									state: isTicked ? 'ticked' : 'none',
									onKey: pressedAll,
									onPress: ({ range }) => selecting.onRow(row, range)
								})
						),
				columns.map((column, index) => {
					const cell = column.cell(h, row, row.readAt ?? now);
					const td = TableCell(h, { class: column.align && AT_END }).key(column.id);
					const content =
						index === 0 && href !== undefined
							? h.a
									.ref(RowLink.at(rowLink(options.noun, row)))
									.class(
										'block rounded-sm font-medium outline-hidden hover:underline focus-visible:ring-3 focus-visible:ring-ring/50'
									)
									.attrs({ href, [ROW_LINK]: '' })
									.children(cell)
							: cell;
					return editors
						? editors.cell(td, { id: row.id, field: column.id, content })
						: td.children(content);
				}),
				actions &&
					TableCell(h, { class: 'text-right' })
						.attr(ROW_ACTIONS, '')
						.children(menu ?? actions(row, position))
			);
	};

	const body = (): ReadonlyArray<View.Content<Msg, R | Needs>> => {
		if (loading && skeletonRows > 0)
			return Array.from({ length: skeletonRows }, (_, row) => blank(row));
		if (!loading && !loaded)
			return [
				message(options.failure ?? `Failed to load ${other}. Trying again.`, 'text-destructive')
			];
		if (!loaded?.entries.length)
			return [message(options.narrowed ? 'No results.' : options.empty, 'text-muted-foreground')];
		return loaded.entries.map((row, position) => drawnRow(row, position));
	};

	const move = (label: string, icon: typeof SearchIcon, target: Position | undefined, wide = '') =>
		Button(h, {
			variant: 'outline',
			size: 'icon-sm',
			class: wide,
			props: { disabled: !target, focusableWhenDisabled: true },
			onPress: target && options.onMove(target)
		})
			.attr('aria-label', label)
			.children(Icon(h, icon));

	const previous =
		position.page === 2
			? FIRST_PAGE
			: position.page > 1 && loaded
				? pageBefore(position, loaded)
				: undefined;
	const next = loaded?.next ? { page: position.page + 1, cursor: loaded.next } : undefined;
	const last =
		next && Option.isSome(options.lastCursor) && Option.isSome(pageCount)
			? { page: pageCount.value, cursor: options.lastCursor.value }
			: undefined;

	const toolbar = h.div.class('flex shrink-0 flex-wrap items-center gap-4').children(
		options.search !== undefined &&
			h.div.class('relative w-full max-w-sm sm:w-64').children(
				Icon(
					h,
					SearchIcon,
					'pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground'
				),
				Input(h, {
					class: 'pl-10',
					props: { value: options.search },
					onUpdate: ({ value }) => options.onSearch(value)
				}).attrs({
					type: 'search',
					placeholder: `Search ${options.searches}...`,
					'aria-label': `Search ${options.searches}`
				})
			),
		options.filters,
		h.div.class('ml-auto flex flex-wrap items-center justify-end gap-4 empty:hidden').children(
			options.notice !== '' &&
				h.p
					.class('flex items-center gap-2 text-sm text-pretty')
					.attr('role', 'status')
					.children(Icon(h, CircleAlertIcon, 'size-4 shrink-0'), options.notice),
			options.toolbar
		)
	);

	const head = TableHeader(h, { class: 'sticky top-0 z-10 bg-muted dark:bg-background' }).children(
		TableRow(h, {
			class: cn(
				'hover:[&>th]:bg-muted dark:hover:[&>th]:bg-background',
				!actions && "after:table-cell after:content-['']"
			)
		}).children(
			order &&
				TableHead(h, { class: 'pr-0 pl-1' })
					.style({ width: spread(ORDER_PX), minWidth: `${ORDER_PX}px` })
					.attr('aria-sort', directionOf(order.sort))
					.children(
						Button(h, {
							variant: 'ghost',
							size: 'icon-sm',
							onPress: options.onSort(`${order.sort}.asc`)
						})
							.attrs({ 'aria-label': 'Own order', title: 'Own order' })
							.children(Icon(h, SORT_ICONS[directionOf(order.sort)]))
					),
			selecting &&
				TableHead(h, { class: 'pl-3' })
					.style({ width: spread(TICKS_PX), minWidth: `${TICKS_PX}px` })
					.children(
						TickBox(h, {
							key: 'all',
							label: 'Select all rows',
							state: selecting.state,
							closed: listed === 0,
							onKey: pressedAll,
							onPress: () => selecting.onAll
						})
					),
			columns.map(header),
			actions &&
				TableHead(h)
					.style({ minWidth: `${ACTIONS_PX}px` })
					.children(h.span.class('sr-only').children('Actions'))
		)
	);

	const table = Table(h, {
		class: 'min-w-(--least) table-fixed',
		container: `@container ${within ? 'h-(--box)' : 'max-h-128 max-md:max-h-[min(32rem,60dvh)]'} min-h-0 flex-auto scroll-p-1 scroll-pt-11 overflow-x-auto overflow-y-scroll table-header-gutter`,
		holds: `Table of ${other}`
	}).attr('role', editors && 'grid');
	const drawsOrder = order?.draw !== undefined && count > 0;
	const tbody = TableBody(h, {
		class: cn(endsEarly && '*:last:border-b!', drawsOrder && 'relative isolate')
	});

	const long = options.long?.draw?.(loaded?.entries ?? [], {
		row: drawnRow,
		blank,
		head,
		table,
		body: tbody
	});
	const content: View.Content<Msg, R | Needs> =
		(long?.content as View.Content<Msg, R | Needs> | undefined) ??
		(drawsOrder && order?.draw
			? (order.draw({
					body: tbody,
					around: (rows) => table.children(head, rows as View.Content<Msg>),
					row: (row, position, place, handle) => drawnRow(row, position, place, undefined, handle)
				}) as View.Content<Msg, R | Needs>)
			: undefined) ??
		table.children(head, tbody.children(body()));

	const frame = h.div.class(
		cn('flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border', options.pencils && ROOM)
	);
	const framed = (selecting ? frame.on('keydown', pressedAll, { preventDefault: true }) : frame)
		.style({
			'--least': `calc(${least})`,
			...(within && {
				'--box': `min(32rem, 60dvh, ${HEAD_PX + pageSize * ROW_PX}px + ${SIDEWAYS})`
			})
		})
		.children(
			h.div
				.class('sr-only')
				.attr('role', 'status')
				.children(loading && skeletonRows > 0 ? `Loading ${other}...` : ''),
			content,
			RevealClippedText(h, {}),
			editors?.inFrame
		);

	const isSelecting = selecting !== undefined && selecting.state !== 'none';
	const counted = h.div
		.class(
			cn(
				'flex-1 text-sm text-muted-foreground tabular-nums max-sm:min-h-5 max-sm:basis-full',
				within && 'hidden lg:block',
				isSelecting && 'hidden',
				editors?.foot && 'lg:flex-none'
			)
		)
		.children(
			Option.match(total, {
				onNone: () => '',
				onSome: (count) =>
					within ? '' : `${count.toLocaleString('en')} ${count === 1 ? one : other}`
			})
		);
	const selected =
		selecting &&
		h.div
			.class(
				cn(
					'flex flex-wrap items-center gap-x-2',
					isSelecting && 'min-h-8 basis-full lg:min-h-0 lg:flex-auto'
				)
			)
			.children(
				h.p
					.class('text-sm text-pretty text-muted-foreground tabular-nums')
					.attr('role', 'status')
					.children(isSelecting && selecting.text)
			);

	const footer = h.div
		.class(
			cn(
				'flex shrink-0 items-center justify-between px-2 max-sm:flex-wrap max-sm:gap-y-3',
				(isSelecting || editors?.foot) && 'flex-wrap gap-y-3'
			)
		)
		.children(
			counted,
			editors?.foot,
			selected,
			h.div
				.class(
					cn(
						'flex items-center gap-3 max-sm:w-full sm:gap-8',
						(within || isSelecting) && 'w-full lg:ml-auto lg:w-fit'
					)
				)
				.children(
					h.div.class('flex items-center gap-2').children(
						h.span.class('hidden text-sm font-medium lg:inline').children('Rows per page'),
						h.div.class('w-20').children(
							Select(h, {
								key: 'page-size',
								props: {
									label: 'Rows per page',
									items: sizeItems(options.pageSizes, options.long?.offered),
									value: String(options.long?.size ?? pageSize),
									size: 'sm',
									side: 'top'
								},
								onEmit: { Picked: ({ value }) => options.onPageSize(Number(value)) }
							})
						)
					),
					h.div.class('min-w-28 text-sm font-medium tabular-nums lg:min-w-32').children(
						long?.foot ??
							Option.match(pageCount, {
								onNone: () => `Page ${position.page.toLocaleString('en')}`,
								onSome: (count) =>
									`Page ${position.page.toLocaleString('en')} of ${count.toLocaleString('en')}`
							})
					),
					!long &&
						h.div
							.class('ml-auto flex items-center gap-2 lg:ml-0')
							.children(
								move(
									'Go to first page',
									ChevronsLeftIcon,
									position.page > 1 ? FIRST_PAGE : undefined,
									'hidden lg:flex'
								),
								move('Go to previous page', ChevronLeftIcon, previous),
								move('Go to next page', ChevronRightIcon, next),
								move('Go to last page', ChevronsRightIcon, last, 'hidden lg:flex')
							)
				)
		);

	return h.div
		.class(`flex min-h-0 min-w-0 flex-col ${within ? '@container col-span-full gap-3' : 'gap-6'}`)
		.children(
			toolbar,
			options.note,
			...(options.beside
				? [
						h.div
							.class('flex min-h-0 gap-6')
							.children(
								h.div.class('flex min-h-0 min-w-0 flex-1 flex-col gap-6').children(framed, footer),
								options.beside.content &&
									h.aside
										.key('beside')
										.class('relative w-72 shrink-0 max-[1099px]:hidden')
										.attr('aria-label', 'Numbers')
										.children(
											h.div.class('absolute inset-x-0 top-0').children(options.beside.content)
										)
							)
					]
				: [framed, footer])
		);
};
