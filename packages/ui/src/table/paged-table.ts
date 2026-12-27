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
	TableRow
} from '#repo/components/internal';
import { readAt } from '../action/changes.ts';
import { ROW_ACTIONS, ROW_LINK } from './row-links.ts';

export interface Column<Row, Field extends string> {
	readonly id: string;
	readonly title: string;
	readonly width: number;
	readonly sort?: Field;
	readonly skeleton: <Msg>(h: Html.H<Msg>, share: string) => View.Content<Msg>;
	readonly cell: <Msg>(h: Html.H<Msg>, row: Row, now: number) => View.Content<Msg>;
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
const EDGES_PX = 17;
const SIDEWAYS = 'clamp(0px, (var(--needs) - 100cqw) * 9999, var(--scrollbar-w))';

export const widthOf = (columns: ReadonlyArray<{ readonly width: number }>, actions: boolean) =>
	columns.reduce((sum, { width }) => sum + width, EDGES_PX + (actions ? ACTIONS_PX : 0));

export const PagedTable = <Msg, Row extends { readonly id: string }, Field extends string>(
	h: Html.H<Msg>,
	options: {
		readonly noun: { readonly one: string; readonly other: string };
		readonly columns: ReadonlyArray<Column<Row, Field>>;
		readonly page: AsyncResult.AsyncResult<Page<Row>, unknown>;
		readonly position: Position;
		readonly pageSize: number;
		readonly pageSizes: readonly number[];
		readonly search: string | undefined;
		readonly sort: Sort<Field>;
		readonly defaultSort: Sort<Field>;
		readonly total: Option.Option<number>;
		readonly expectedTotal: Option.Option<number>;
		readonly lastCursor: Option.Option<string | null>;
		readonly filters: View.Children<Msg, never>[number];
		readonly narrowed: boolean;
		readonly notice: string;
		readonly failure?: string | undefined;
		readonly href: (row: Row) => string;
		readonly toolbar: View.Children<Msg, never>;
		readonly actions: false | ((row: Row, index: number) => View.Children<Msg, never>[number]);
		readonly onSearch: (text: string) => Msg;
		readonly onSort: (sort: Sort<Field>) => Msg;
		readonly onPageSize: (size: number) => Msg;
		readonly onMove: (position: Position) => Msg;
		readonly within: boolean;
	}
) => {
	const { columns, position, pageSize, total, actions, within } = options;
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
				class: '-ml-2.75',
				onPress: options.onSort(next[direction] as Sort<Field>)
			}).children(column.title, Icon(h, SORT_ICONS[direction], 'ml-2'))
		);
	};

	const message = (text: string, tone: string) =>
		TableRow(h, { class: 'hover:bg-transparent' })
			.key('message')
			.children(
				TableCell(h, { class: `p-0 ${within ? 'h-[calc(var(--box)-3.75rem)]' : 'h-24'} ${tone}` })
					.attr('colspan', String(columns.length + (actions ? 1 : 0)))
					.children(
						h.div
							.class('sticky left-0 w-[100cqw] px-2 text-center whitespace-normal')
							.children(text)
					)
			);

	const body = (): ReadonlyArray<View.Content<Msg>> => {
		if (loading && skeletonRows > 0)
			return Array.from({ length: skeletonRows }, (_, row) =>
				TableRow(h, { class: ROW })
					.key(`skeleton-${row}`)
					.attr('aria-hidden', 'true')
					.children(
						columns.map((column, index) =>
							TableCell(h)
								.key(column.id)
								.children(column.skeleton(h, shareOf(row, index)))
						),
						actions && TableCell(h).children(Skeleton(h, { class: 'size-8' }))
					)
			);
		if (!loading && !loaded)
			return [
				message(options.failure ?? `Failed to load ${other}. Trying again.`, 'text-destructive')
			];
		if (!loaded?.entries.length)
			return [message(options.narrowed ? 'No results.' : `No ${other}.`, 'text-muted-foreground')];
		return loaded.entries.map((row, position) =>
			TableRow(h, { class: `${ROW} cursor-pointer has-data-popup-open:bg-muted/50` })
				.key(row.id)
				.children(
					columns.map((column, index) => {
						const cell = column.cell(h, row, now);
						return TableCell(h)
							.key(column.id)
							.children(
								index === 0
									? h.a
											.ref(RowLink.at(options.href(row)))
											.class(
												'block rounded-sm font-medium outline-hidden hover:underline focus-visible:ring-3 focus-visible:ring-ring/50'
											)
											.attrs({ href: options.href(row), [ROW_LINK]: '' })
											.children(cell)
									: cell
							);
					}),
					actions && TableCell(h).attr(ROW_ACTIONS, '').children(actions(row, position))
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
					placeholder: `Search ${other}...`,
					'aria-label': `Search ${other}`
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

	const content: View.Content<Msg> = Table(h, {
		class: 'table-fixed',
		container: `@container ${within ? 'h-(--box)' : 'max-h-[min(32rem,60dvh)]'} min-h-0 flex-auto scroll-p-1 scroll-pt-11 overflow-x-auto overflow-y-scroll table-header-gutter`
	}).children(
		TableHeader(h, { class: 'sticky top-0 z-10 bg-muted dark:bg-background' }).children(
			TableRow(h, {
				class: 'hover:[&>th]:bg-muted dark:hover:[&>th]:bg-background'
			}).children(
				columns.map(header),
				actions &&
					TableHead(h)
						.style({ width: `${ACTIONS_PX}px`, minWidth: `${ACTIONS_PX}px` })
						.children(h.span.class('sr-only').children('Actions'))
			)
		),
		TableBody(h, { class: endsEarly ? '*:last:border-b!' : '' }).children(body())
	);

	const table = h.div
		.class('flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border')
		.style(
			within ? { '--box': `min(32rem, 60dvh, ${HEAD_PX + pageSize * ROW_PX}px + ${SIDEWAYS})` } : {}
		)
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
				onSome: (count) =>
					within ? '' : `${count.toLocaleString('en')} ${count === 1 ? one : other}`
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

	return h.div
		.class(`flex min-h-0 min-w-0 flex-col ${within ? '@container col-span-full gap-3' : 'gap-6'}`)
		.children(toolbar, table, footer);
};
