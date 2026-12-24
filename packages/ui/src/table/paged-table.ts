import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import type { View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button } from '../shadcn/button.ts';
import {
	ArrowDownIcon,
	ArrowUpDownIcon,
	ArrowUpIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ChevronsLeftIcon,
	ChevronsRightIcon,
	CircleAlertIcon,
	Icon,
	SearchIcon
} from '../shadcn/icon.ts';
import { Input } from '../shadcn/input.ts';
import { Select } from '../shadcn/select.ts';
import { Skeleton } from '../shadcn/skeleton.ts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../shadcn/table.ts';
import { RevealClippedText } from './clipped-text.ts';
import { ROW_ACTIONS, ROW_LINK } from './row-links.ts';

export interface Column<Row, Field extends string> {
	readonly id: string;
	readonly title: string;
	readonly width: number;
	readonly sort?: Field;
	readonly skeleton: 'text' | 'badge' | 'avatar' | 'action';
	readonly cell: <Msg>(h: Html.H<Msg>, row: Row) => View.Content<Msg>;
}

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

export const FIRST_PAGE: Position = { page: 1, cursor: null };

export const pageBefore = <Row>({ page }: Position, { previous }: Page<Row>): Position =>
	page <= 2 || previous === null ? FIRST_PAGE : { page: page - 1, cursor: previous };

const TEXT_SHARES = ['52%', '41%', '58%', '46%', '55%', '43%', '50%'];

const SkeletonCell = <Msg>(
	h: Html.H<Msg>,
	kind: Column<never, never>['skeleton'],
	row: number,
	column: number
) => {
	const bar = Skeleton(h, { class: 'h-4' }).style({
		width: TEXT_SHARES[(row + column * 3) % TEXT_SHARES.length]
	});
	if (kind === 'action') return Skeleton(h, { class: 'size-8' });
	if (kind === 'badge') return Skeleton(h, { class: 'h-5 w-20 rounded-4xl' });
	if (kind === 'text') return h.div.class('flex h-5 items-center').children(bar);
	return h.div
		.class('flex items-center gap-2')
		.children(
			Skeleton(h, { class: 'size-8 shrink-0 rounded-full' }),
			h.div.class('min-w-0 flex-1').children(bar)
		);
};

const SORT_ICONS = {
	ascending: ArrowUpIcon,
	descending: ArrowDownIcon,
	none: ArrowUpDownIcon
};

export const PagedTable = <Msg, Row extends { readonly id: string }, Field extends string>(
	h: Html.H<Msg>,
	options: {
		readonly noun: { readonly one: string; readonly other: string };
		readonly columns: ReadonlyArray<Column<Row, Field>>;
		readonly page: AsyncResult.AsyncResult<Page<Row>, unknown>;
		readonly position: Position;
		readonly pageSize: number;
		readonly pageSizes: readonly number[];
		readonly search: string;
		readonly sort: Sort<Field>;
		readonly defaultSort: Sort<Field>;
		readonly total: Option.Option<number>;
		readonly expectedTotal: Option.Option<number>;
		readonly lastCursor: Option.Option<string | null>;
		readonly filters: View.Content<Msg>;
		readonly notice: string;
		readonly href: (row: Row) => string;
		readonly toolbar: View.Content<Msg> | false;
		readonly actions: (row: Row, index: number) => View.Content<Msg>;
		readonly onSearch: (text: string) => Msg;
		readonly onSort: (sort: Sort<Field>) => Msg;
		readonly onPageSize: (size: number) => Msg;
		readonly onMove: (position: Position) => Msg;
	}
) => {
	const { columns, position, pageSize, total } = options;
	const { one, other } = options.noun;
	const loaded = Option.getOrUndefined(AsyncResult.value(options.page));
	const loading = AsyncResult.isInitial(options.page);
	const skeletonRows = Option.match(options.expectedTotal, {
		onNone: () => pageSize,
		onSome: (count) => Math.min(Math.max(count - (position.page - 1) * pageSize, 0), pageSize)
	});
	const pageCount = Option.map(total, (count) =>
		Math.max(position.page, Math.ceil(count / pageSize))
	);

	const header = (column: Column<Row, Field>): View.Content<Msg> => {
		const head = TableHead(h)
			.key(column.id)
			.style({ width: `${column.width}px`, minWidth: `${column.width}px` });
		const { sort } = column;
		if (!sort) return head.children(column.title);
		const direction =
			options.sort === `${sort}.asc`
				? 'ascending'
				: options.sort === `${sort}.desc`
					? 'descending'
					: 'none';
		const next = {
			none: `${sort}.asc`,
			ascending: `${sort}.desc`,
			descending: options.defaultSort
		};
		return head.attr('aria-sort', direction).children(
			Button(h, {
				variant: 'ghost',
				size: 'sm',
				class: '-ml-3',
				onPress: options.onSort(next[direction] as Sort<Field>)
			}).children(column.title, Icon(h, SORT_ICONS[direction], 'ml-2'))
		);
	};

	const message = (text: string, tone: string) =>
		TableRow(h, { class: 'hover:bg-transparent' })
			.key('message')
			.children(
				TableCell(h, { class: `h-24 p-0 ${tone}` })
					.attr('colspan', String(columns.length + 1))
					.children(
						h.div
							.class('sticky left-0 w-[100cqw] px-2 text-center whitespace-normal')
							.children(text)
					)
			);

	const body = (): ReadonlyArray<View.Content<Msg>> => {
		if (loading && skeletonRows > 0)
			return Array.from({ length: skeletonRows }, (_, row) =>
				TableRow(h)
					.key(`skeleton-${row}`)
					.attr('aria-hidden', 'true')
					.children(
						columns.map((column, index) =>
							TableCell(h)
								.key(column.id)
								.children(SkeletonCell(h, column.skeleton, row, index))
						),
						TableCell(h).children(SkeletonCell(h, 'action', row, columns.length))
					)
			);
		if (!loading && !loaded)
			return [message(`Failed to load ${other}. Trying again.`, 'text-destructive')];
		if (!loaded?.entries.length) return [message('No results.', 'text-muted-foreground')];
		return loaded.entries.map((row, position) =>
			TableRow(h, { class: 'cursor-pointer has-data-popup-open:bg-muted/50' })
				.key(row.id)
				.children(
					columns.map((column, index) => {
						const cell = column.cell(h, row);
						return TableCell(h)
							.key(column.id)
							.children(
								index === 0
									? h.a
											.ref(RowLink.at(row.id))
											.class(
												'block rounded-sm font-medium outline-hidden hover:underline focus-visible:ring-3 focus-visible:ring-ring/50'
											)
											.attrs({ href: options.href(row), [ROW_LINK]: '' })
											.children(cell)
									: cell
							);
					}),
					TableCell(h).attr(ROW_ACTIONS, '').children(options.actions(row, position))
				)
		);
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
				placeholder: `Search ${other}...`,
				'aria-label': `Search ${other}`
			})
		),
		options.filters,
		h.div.class('ml-auto flex flex-wrap items-center justify-end gap-4').children(
			options.notice !== '' &&
				h.p
					.class('flex items-center gap-2 text-sm text-pretty')
					.attr('role', 'status')
					.children(Icon(h, CircleAlertIcon, 'size-4 shrink-0'), options.notice),
			options.toolbar
		)
	);

	const content: View.Content<Msg> = Table(h, {
		class: 'table-fixed',
		container:
			'@container max-h-[min(32rem,60dvh)] min-h-0 flex-auto scroll-p-1 scroll-pt-11 overflow-auto scrollbar-stable table-header-gutter'
	}).children(
		TableHeader(h, { class: 'sticky top-0 z-10 bg-muted dark:bg-background' }).children(
			TableRow(h, {
				class: 'hover:[&>th]:bg-muted dark:hover:[&>th]:bg-background'
			}).children(
				columns.map(header),
				TableHead(h)
					.style({ width: '52px', minWidth: '52px' })
					.children(h.span.class('sr-only').children('Actions'))
			)
		),
		TableBody(h).children(body())
	);

	const table = h.div
		.class('flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border')
		.children(
			h.div
				.class('sr-only')
				.attr('role', 'status')
				.children(loading && skeletonRows > 0 ? `Loading ${other}...` : ''),
			content,
			RevealClippedText(h, {})
		);

	const footer = h.div.class('flex shrink-0 items-center justify-between px-2').children(
		h.div.class('hidden flex-1 text-sm text-muted-foreground tabular-nums lg:block').children(
			Option.match(total, {
				onNone: () => '',
				onSome: (count) => `${count.toLocaleString('en')} ${count === 1 ? one : other}`
			})
		),
		h.div.class('flex w-full items-center gap-8 lg:w-fit').children(
			h.div.class('hidden items-center gap-2 lg:flex').children(
				h.span.class('text-sm font-medium').children('Rows per page'),
				h.div.class('w-20').children(
					Select(h, {
						key: 'page-size',
						props: {
							label: 'Rows per page',
							items: options.pageSizes.map((size) => ({
								value: String(size),
								label: String(size)
							})),
							value: String(pageSize),
							size: 'sm',
							side: 'top'
						},
						onEmit: { Picked: ({ value }) => options.onPageSize(Number(value)) }
					})
				)
			),
			h.div.class('text-sm font-medium tabular-nums lg:min-w-32').children(
				Option.match(pageCount, {
					onNone: () => `Page ${position.page}`,
					onSome: (count) => `Page ${position.page} of ${count}`
				})
			),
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

	return h.div.class('flex min-h-0 min-w-0 flex-col gap-6').children(toolbar, table, footer);
};
