import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import { Command, Component, Head, type Query, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import {
	Anchor,
	anchorLabel,
	Button,
	buttonClass,
	ClippedText,
	Columns3Icon,
	DownloadIcon,
	DropdownMenu,
	Icon,
	PlusIcon,
	XIcon
} from '#repo/components/internal';
import {
	ARCHIVED_AT,
	askedIn,
	filterableIn,
	idsIn,
	listingOf,
	PAGE_SIZES,
	PageSize,
	startOrder,
	titleOfMany,
	USUAL_SIZE,
	type ListAddress as Address,
	type AnyResource,
	type AvailableAlone,
	type Filtered
} from '#repo/core/internal';
import { entriesIn } from '#repo/fields/internal';
import { changesAfter } from '../action/changes.ts';
import { ON_A_PHONE, TypedCells } from '../cells/cells.ts';
import { AnyAct, editorsIn, isEditedInList, KeptEdits, pencilsIn } from '../cells/late-list.ts';
import {
	CLOSED,
	FILTER_KEY,
	entriesOf,
	filterBar,
	FilterOpener,
	FilterState,
	latePopup,
	needsButton,
	openedBy,
	openerId
} from '../filters/filter-bar.ts';
import { nameKey } from '../filters/filter-words.ts';
import { Focus, FocusIfLost, FocusInPlaceIfLost } from '../focus.ts';
import { ReadServed, RefreshRows } from '../resource/panel-queries.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import {
	FIRST_PAGE,
	PageBox,
	pageBefore,
	PagedTable,
	Position,
	RowLink,
	rowLink,
	widthOf,
	type Column,
	type Page,
	type Sort
} from '../table/paged-table.ts';
import {
	ARCHIVED,
	ARCHIVED_BY,
	archivedColumn,
	archivedTitle,
	hasSides,
	searchOf,
	Side,
	sideLinks,
	sideOf
} from './archive.ts';
import {
	alwaysIn,
	AnyRow,
	isOther,
	labelsOf,
	PageEvents,
	valuesOf,
	withTrends,
	type Kit
} from './kit.ts';
import { exportClosed } from './exporting.ts';
import { popupFallback } from './fallbacks.ts';
import { emptyLens, listIntro } from './list-intro.ts';
import { BLOCKED, COLUMNS_POPUP, itemOf, message, noticeOn } from './parts.ts';
import { Choice, columnsIn, columnsOf, Kept, pageSizeOf } from './person-store.ts';
import { rowTrendColumn, rowTrendQueries, type Results } from './row-trends.ts';
import { partAs, partOf, prefixOf, RouteValue, type AnyRoutes } from './routes.ts';
import { rowMenuOf } from './row-menu.ts';
import { SavedChange } from './saved.ts';
import {
	allOf,
	cleared,
	countOf,
	EndedRun,
	followed,
	isEmptied,
	manyOf,
	NOTHING,
	pagePicked,
	REFUSED,
	rowPicked,
	Selection,
	type PageOfRows
} from './selection.ts';

const Alone = Schema.Json as unknown as Schema.Codec<AvailableAlone<AnyResource>, unknown>;

export const ListProps = Schema.Struct({
	route: RouteValue,
	saved: Schema.Array(SavedChange),
	landings: Schema.Int,
	person: Schema.String,
	kept: Kept,
	letters: Schema.Boolean,
	available: Schema.NullOr(Alone),
	ended: Schema.Array(EndedRun),
	exporting: Schema.Boolean
});

const RowsProps = Schema.Struct({
	...ListProps.fields,
	within: Schema.optional(
		Schema.Struct({ list: Schema.String, through: Schema.String, id: Schema.String })
	)
});
type RowsProps = typeof RowsProps.Type;

export const ListHeading = Html.ref('ListHeading', 'button');

const Limit = Schema.Struct({ field: Schema.String, values: Schema.Array(Schema.Unknown) });

const ListMessage = UiSchema.TaggedEnum({
	ReadFirst: {},
	Typed: { text: Schema.String },
	PausedTyping: { text: Schema.String },
	PickedSide: { side: Side },
	PickedLimit: Limit.fields,
	MovedFilter: { state: FilterState },
	ChangedFilter: Limit.fields,
	ClearedFilters: { fields: Schema.Array(Schema.String), to: Schema.String },
	PickedSort: { sort: Schema.String },
	PickedPageSize: { size: Schema.Number },
	OpenedColumns: { open: Schema.Boolean },
	ChoseColumns: { choice: Schema.NullOr(Choice) },
	MovedPage: { page: Schema.Int, cursor: Schema.NullOr(Schema.String) },
	RefusedCursor: {},
	EmptiedPage: { position: Position },
	PickedAction: { action: Schema.String, row: AnyRow, index: Schema.Int },
	PickedAlone: { action: Schema.String },
	PickedRow: { row: Schema.String, range: Schema.Boolean },
	PickedPage: { ticked: Schema.Boolean },
	PickedEverything: {},
	ClearedSelection: {},
	FollowedRows: {},
	PickedForMany: { action: Schema.String },
	ClickedNew: {},
	PressedExport: {},
	AskedAgain: { resource: Schema.String },
	Landed: {},
	Edited: { act: AnyAct },
	ChangedPhone: { phone: Schema.Boolean }
});

const Acted = Schema.Struct({ id: Schema.String, row: Schema.Int, landed: Schema.Boolean });

const ONLY = 'only ';

const isAsked = ({ field, values }: typeof Limit.Type, address: object) =>
	JSON.stringify(valuesOf(address)[field] ?? []) === JSON.stringify(values);

const headerWidth = (title: string, sorts: boolean) => title.length * 8 + (sorts ? 48 : 16);

interface TableRow extends AnyRow {
	readonly id: string;
}

export const listPageOf = (kit: Kit, routes: AnyRoutes) => {
	const { resource, queries, noun } = kit;
	const { resourceName, lens } = resource;
	const { noun: records } = kit.acts;
	const RowMenu = rowMenuOf(kit);
	const name = lens?.lensId ?? resourceName;
	const Heading = Html.ref(`${name}Heading`, 'h1');
	const ColumnsPopup = Component.lazy('Columns', () =>
		import('./columns.ts').then(({ columnsPopupOf }) => columnsPopupOf(kit))
	);

	const FilterPopup = latePopup(kit);

	type PageResult = Query.Result<typeof queries.ReadPage>;

	const prefixIn = ({ within }: RowsProps) => (within ? prefixOf(within.list) : '');

	const [columnsKey, pageSizeKey] = [columnsOf(name), pageSizeOf(name)];
	const usualSize = ({ kept }: RowsProps) =>
		PAGE_SIZES.find((size) => size === kept[pageSizeKey]) ?? USUAL_SIZE;

	const addressOf = (props: RowsProps) => {
		const address = partOf(props.route.search, prefixIn(props)) as unknown as Address<AnyResource>;
		const { page, page_size = page > 1 ? USUAL_SIZE : usualSize(props) } = address;
		return Object.assign({}, address, { page_size });
	};

	const positionIn = (props: RowsProps): Position => {
		const { page, cursor } = addressOf(props);
		return page > 1 && cursor !== undefined ? { page, cursor } : FIRST_PAGE;
	};

	const listingIn = (props: RowsProps) => {
		const { person, within } = props;
		const listing = listingOf(kit.seenBy(person), addressOf(props));
		return within
			? { ...listing, filters: { ...listing.filters, [within.through]: [within.id] } }
			: listing;
	};

	const filteredIn = (props: RowsProps) => {
		if (!kit.mayOpen(props.person, 'list')) return undefined;
		return { filtered: Struct.omit(listingIn(props), ['sort', 'take']) };
	};

	const isSided = (person: string) => hasSides(kit, person);

	const sideIn = (props: RowsProps) =>
		isSided(props.person) ? sideOf(listingIn(props).filters) : undefined;

	const sideAsked = (props: RowsProps, side: Side, isRead: boolean) => {
		const asked = isSided(props.person) ? filteredIn(props) : undefined;
		if (!asked || sideIn(props) === side) return asked;
		const others = Struct.omit(valuesOf(asked.filtered.filters), [ARCHIVED]);
		return isRead
			? {
					filtered: {
						...asked.filtered,
						filters: { ...others, ...(side === 'archived' && { [ARCHIVED]: [true] }) }
					}
				}
			: undefined;
	};

	const sideHref = (props: RowsProps, side: Side) => {
		const { route, within } = props;
		const search = {
			...route.search,
			...partAs(prefixIn(props), {
				...searchOf(side),
				page: 1,
				cursor: undefined,
				page_size: within ? addressOf(props).page_size : undefined
			})
		};
		return routes.print({
			...route,
			search: Object.fromEntries(Object.entries(search).filter(([, value]) => value !== undefined))
		});
	};

	const isOpenIn = (props: RowsProps) => {
		const { person, within } = props;
		const [isHidden, sided] = [kit.mayHide(person), isSided(person)];
		return (field: string) =>
			field !== within?.through && !(sided && field === ARCHIVED) && !isHidden(field);
	};

	const chosenIn = (props: RowsProps) =>
		Struct.pick(
			askedIn(resource, addressOf(props)),
			filterableIn(resource).filter(isOpenIn(props))
		);

	const filtersIn = (props: RowsProps) => kit.seenBy(props.person).filters.filter(isOpenIn(props));

	const namedIn = (props: RowsProps) =>
		Object.entries(chosenIn(props)).flatMap(([field, values]) =>
			kit.field(field).relation
				? values.flatMap((value) => (value === null ? [] : [{ field, value }]))
				: []
		);

	const namesIn = (props: RowsProps) => {
		const [by = 'id'] = kit.seenBy(props.person).sorts;
		return namedIn(props).map(({ field, value }) => ({
			listing: {
				search: '',
				filters: { [field]: [value] } as Filtered<AnyResource>['filters'],
				sort: { by, descending: false },
				take: PageSize.literals[0]
			},
			cursor: null
		}));
	};

	const pageAfter = (
		result: PageResult,
		saved: readonly SavedChange[]
	): AsyncResult.AsyncResult<Page<TableRow>, unknown> => {
		const changes = changesAfter(saved, result);
		return AsyncResult.map(result, (page) => ({
			...page,
			entries: page.entries.flatMap((row) => {
				const now = kit.afterSaved(row, changes);
				return now ? [{ ...now, id: now.record.id }] : [];
			})
		}));
	};

	const rowAfter = (
		acted: typeof Acted.Type | null,
		result: PageResult,
		saved: readonly SavedChange[]
	) => {
		if (!acted || !saved.some(({ id }) => id === acted.id)) return undefined;
		const entries = Option.getOrUndefined(AsyncResult.value(pageAfter(result, saved)))?.entries;
		return entries?.some((row) => kit.recordIn(row) === acted.id)
			? undefined
			: (entries?.[acted.row] ?? entries?.at(-1));
	};

	const fieldsFor = (person: string, through = '') =>
		kit.seenBy(person).list.filter((id) => id !== through);

	const startFor = (person: string, through?: string) =>
		withTrends(fieldsFor(person, through), kit.trendsFor(person));

	const trendsIn = ({ person, kept }: RowsProps) => {
		const columns = columnsIn(kept, name);
		return kit.trendsFor(person).filter(({ id }) => columns[id] !== false);
	};

	const shownIn = (props: RowsProps) => {
		const { person, kept, within } = props;
		const columns = columnsIn(kept, name);
		const start = fieldsFor(person, within?.through);
		const always = alwaysIn(kit, start);
		const fields = [
			...start.filter((id) => id === always || columns[id] !== false),
			...Object.keys(resource.schema.fields).filter(
				(id) => columns[id] === true && isOther(kit, person, start)(id)
			)
		];
		return withTrends(fields, trendsIn(props));
	};

	const columnsFor = (
		person: string,
		shown: readonly string[],
		{ side, results = {} }: { readonly side?: Side | null; readonly results?: Results } = {}
	): ReadonlyArray<Column<TableRow, string>> => {
		const seen = kit.seenBy(person);
		const { sorts } = seen;
		const stamped =
			side === 'archived' &&
			kit.mayShow(person)(ARCHIVED_AT) &&
			ARCHIVED_AT in resource.schema.fields;
		const own = shown.filter((id) => !stamped || id !== ARCHIVED_AT);
		const columns = own.map((id, index): Column<TableRow, string> => {
			const trend = kit.trends.find((trend) => trend.id === id);
			if (trend) return rowTrendColumn(trend, results[id]);
			const { title, width, skeleton, cell } = kit.field(id);
			const own = kit.cells[id];
			return {
				id,
				title,
				width: resource.widths[id] ?? Math.max(width, headerWidth(title, sorts.includes(id))),
				skeleton,
				...(sorts.includes(id) && { sort: id }),
				cell: (h, row, now) => {
					const { record, labels, withheld } = row;
					const values = valuesOf(record);
					if (kit.isHidden(id, person, values, withheld))
						return ClippedText(h, index === 0 ? record.id : '');
					const [value, label] = [values[id], labelsOf({ labels })[id]];
					return own
						? own(h, { value, label, record: values, now })
						: cell(h, {
								value: value as never,
								label,
								now,
								record: record.id,
								linked: index === 0
							});
				}
			};
		});
		return stamped ? columns.toSpliced(1, 0, archivedColumn(kit, seen, person)) : columns;
	};

	const exportedIn = (props: RowsProps) => {
		const { person } = props;
		const shown = shownIn(props);
		return columnsFor(person, shown, { side: sideIn(props) ?? null }).flatMap(({ id }, index) => {
			if (!(id in resource.schema.fields)) return [];
			const isStamp = id === ARCHIVED_AT && index === 1 && sideIn(props) === 'archived';
			return isStamp && !shown.includes(ARCHIVED_BY) && kit.mayShow(person)(ARCHIVED_BY)
				? [id, ARCHIVED_BY]
				: [id];
		});
	};

	const narrowableFor = (person: string, through = '') =>
		kit.referencesFor(person).filter((field) => field !== through);

	const offersMenu = (person: string, through?: string) =>
		kit.mayAct(person) || narrowableFor(person, through).length > 0;

	const narrowingsOn = ({ record, labels, withheld }: TableRow, props: RowsProps) => {
		const { person, within } = props;
		const held = valuesOf(record);
		const chosen = chosenIn(props);
		const found = narrowableFor(person, within?.through).flatMap((field) => {
			const label = labelsOf({ labels })[field];
			if (!label || kit.isHidden(field, person, held, withheld)) return [];
			const values = chosen[field];
			const isChosen = (id: unknown) => values?.length === 1 && values[0] === id;
			const each =
				kit.field(field).kind === 'relations'
					? entriesIn({ value: idsIn(held[field]), label })
					: [{ id: held[field], name: label }];
			return each.flatMap(({ id, name }) => (isChosen(id) ? [] : [{ field, name, values: [id] }]));
		});
		return found.map(({ field, name, values }) => {
			const isShared = found.some((other) => other.field !== field && other.name === name);
			const label = `Only ${name}${isShared ? ` (${kit.field(field).title.toLowerCase()})` : ''}`;
			return { field, values, label };
		});
	};

	const selects = (person: string) => kit.manyFor(person).length > 0;

	const startIn = (props: RowsProps): Sort<string> => {
		const { by, descending } = startOrder(kit.seenBy(props.person), listingIn(props).filters);
		return `${by}.${descending ? 'desc' : 'asc'}`;
	};

	const underOf = (props: RowsProps) => {
		const { search, filters } = listingIn(props);
		return JSON.stringify([search, filters]);
	};

	const listOf = ({ within }: RowsProps) => within?.list ?? '';

	const pageOfRows = (
		props: RowsProps,
		{
			page,
			neighbours
		}: {
			readonly page: PageResult;
			readonly neighbours: ReadonlyArray<{ readonly result: PageResult }>;
		}
	): PageOfRows => {
		const { sort, take } = listingIn(props);
		const recordsIn = (result: PageResult) =>
			Option.match(AsyncResult.value(pageAfter(result, props.saved)), {
				onNone: () => [],
				onSome: ({ entries }) =>
					entries.flatMap((row) => {
						const id = kit.recordIn(row);
						return id === undefined ? [] : [{ id, row }];
					})
			});
		return {
			at: JSON.stringify([sort, take, positionIn(props).cursor]),
			rows: recordsIn(page).map(({ id, row }) => ({
				id,
				title: kit.titleOf(row, props.person),
				row: row.id
			})),
			near: new Set(neighbours.flatMap(({ result }) => recordsIn(result).map(({ id }) => id)))
		};
	};

	const followedIn = (
		selection: Selection,
		props: RowsProps,
		queries: Parameters<typeof pageOfRows>[1]
	) => {
		const results = [queries.page, ...queries.neighbours.map(({ result }) => result)];
		const isRead = results.every((result) => AsyncResult.isSuccess(result) && !result.waiting);
		return followed(selection, {
			under: underOf(props),
			ended: props.ended.filter(
				({ shown }) => shown === null || shown === (sideOf(listingIn(props).filters) ?? 'any')
			),
			page: isRead ? pageOfRows(props, queries) : undefined
		});
	};

	const editorsFor = editorsIn(kit);
	const edited = (act: typeof AnyAct.Type) => ListMessage.Edited({ act });

	const listedIn = (
		props: RowsProps,
		queries: Parameters<typeof pageOfRows>[1] & {
			readonly total: Query.Result<typeof kit.queries.CountRecords>;
		}
	) => {
		const { person, route, saved } = props;
		const { search, filters } = listingIn(props);
		const seen = kit.seenBy(person);
		const position = positionIn(props);
		const page = Option.getOrUndefined(AsyncResult.value(pageAfter(queries.page, saved)));
		const results = [queries.page, ...queries.neighbours.map(({ result }) => result)];
		const { at, near } = pageOfRows(props, queries);
		const path = routes.printPath(route);
		const narrowing = [...kit.narrowedBy(person), ...Object.keys(filters)];
		return {
			person,
			list: listOf(props),
			route,
			path,
			at: JSON.stringify([path, listOf(props), underOf(props), at]),
			rows: page?.entries,
			fields: shownIn(props),
			near,
			narrows: (field: string) =>
				narrowing.includes(field) || (search !== '' && seen.search.includes(field)),
			saved,
			isSettled:
				results.every((result) => AsyncResult.isSuccess(result) && !result.waiting) &&
				changesAfter(saved, queries.page).length === 0,
			first: (position.page - 1) * addressOf(props).page_size + 1,
			total: totalIn(queries.total),
			previous: page && position.page > 1 ? pageBefore(position, page) : undefined,
			next: page?.next ? { page: position.page + 1, cursor: page.next } : undefined
		};
	};

	const totalIn = (result: Query.Result<typeof queries.CountRecords>) =>
		Option.getOrUndefined(AsyncResult.value(result))?.count;

	const pageAt = (props: RowsProps) =>
		kit.mayOpen(props.person, 'list')
			? { listing: listingIn(props), cursor: positionIn(props).cursor }
			: undefined;

	const neighboursOf = (props: RowsProps, shown: PageResult) =>
		Option.match(AsyncResult.value(shown), {
			onNone: () => [],
			onSome: (page) => {
				const position = positionIn(props);
				const listing = listingIn(props);
				return [
					...(position.page > 1 ? [pageBefore(position, page).cursor] : []),
					...(page.next ? [page.next] : [])
				].map((cursor) => ({ listing, cursor }));
			}
		});

	const ListAhead = Html.component({
		name: `${name}List`,
		props: ListProps,
		model: Schema.Null,
		message: Schema.Never,
		queries: {
			page: { query: queries.ReadPage, args: ({ props }) => pageAt(props) },
			neighbours: {
				queryMany: queries.ReadPage,
				args: ({ props, queries }) => neighboursOf(props, queries.page)
			}
		}
	}).make({ init: () => null, update: {}, view: (h) => h.el('template') });

	const trendQueries = rowTrendQueries(kit.trends, trendsIn, ({ entries }: Page<AnyRow>) =>
		entries.map(({ record }) => record.id)
	) as unknown as Record<never, never>;

	const ListPage = Html.component({
		name: `${name}List`,
		props: RowsProps,
		model: Schema.Struct({
			isRead: Schema.Boolean,
			typing: Schema.NullOr(Schema.String),
			acted: Schema.NullOr(Acted),
			limit: Schema.NullOr(Limit),
			columns: Schema.NullOr(Schema.Boolean),
			filter: FilterState,
			selection: Selection,
			edits: KeptEdits,
			phone: Schema.Boolean
		}),
		reads: { cells: { provider: TypedCells, optional: true } },
		restore: (model) => ({ ...model, edits: null }),
		message: ListMessage,
		events: PageEvents,
		queries: {
			served: {
				query: ReadServed,
				args: ({ props }) => (selects(props.person) ? {} : undefined)
			},
			page: {
				query: queries.ReadPage,
				args: ({ props }) => pageAt(props),
				dropPrevious: true,
				onChange: (result) =>
					Option.exists(AsyncResult.error(result), ({ _tag }) => _tag === 'CursorRefused')
						? ListMessage.RefusedCursor()
						: undefined
			},
			neighbours: {
				queryMany: queries.ReadPage,
				args: ({ props, queries }) => neighboursOf(props, queries.page)
			},
			named: {
				queryMany: queries.ReadPage,
				args: ({ props }) => (kit.mayOpen(props.person, 'list') ? namesIn(props) : [])
			},
			total: {
				query: queries.CountRecords,
				args: ({ props }) => filteredIn(props)
			},
			expectedTotal: {
				query: queries.CountRecords,
				args: ({ props }) => filteredIn(props),
				dropPrevious: true
			},
			active: {
				query: queries.CountRecords,
				args: ({ props, model }) => sideAsked(props, 'active', model.isRead)
			},
			archived: {
				query: queries.CountRecords,
				args: ({ props, model }) => sideAsked(props, 'archived', model.isRead)
			},
			lastPage: {
				query: queries.FindLastPage,
				args: ({ props }) =>
					kit.mayOpen(props.person, 'list') ? { listing: listingIn(props) } : undefined,
				dropPrevious: true
			},
			...trendQueries
		}
	}).make({
		init: ({ props }) => ({
			isRead: false,
			typing: null,
			acted: null,
			limit: null,
			columns: null,
			filter: CLOSED,
			selection: { ...NOTHING, under: underOf(props) },
			edits: null,
			phone: false
		}),
		onPropsChange: ({ landings }, previous) =>
			landings === previous.landings ? undefined : ListMessage.Landed(),
		update: ($, message) => {
			const { route, within } = $.props;
			const heading = within ? ListHeading.at(within.list) : Heading;
			const size = addressOf($.props).page_size;
			const patch = (
				search: { readonly page?: number; readonly [part: string]: unknown },
				history: 'push' | 'replace' = 'push'
			) =>
				Router.patchSearch(
					routes,
					route,
					partAs(prefixIn($.props), {
						page: undefined,
						cursor: undefined,
						page_size:
							within || (search.page ?? 1) > 1 || size !== usualSize($.props) ? size : undefined,
						...search
					}),
					{ history }
				).pipe(Command.asNoop);
			const filterBy = (
				{ field, values }: typeof Limit.Type,
				history: 'push' | 'replace' = 'push'
			) => patch({ [field]: values.length > 0 ? values : undefined }, history);
			const focusBox = FocusIfLost.make({ ref: PageBox.at(listOf($.props)) }).pipe(Command.asNoop);
			return ListMessage.match(message, {
				ReadFirst: () => $.evolve({ isRead: () => true }),
				Typed: ({ text }) => $.evolve({ typing: () => text }),
				PausedTyping: ({ text }) =>
					$.evolve({ typing: () => null }).run(
						patch({ search: text }, addressOf($.props).search === '' ? 'push' : 'replace')
					),
				PickedSide: ({ side }) => $.run(patch(searchOf(side))),
				PickedLimit: (limit) => $.evolve({ limit: () => limit }).run(filterBy(limit)),
				MovedFilter: ({ state }) => $.evolve({ filter: () => state }),
				ChangedFilter: (narrowing) =>
					$.evolve({ filter: (state) => ({ ...state, changed: true }) }).run(
						filterBy(narrowing, $.model.filter.open && $.model.filter.changed ? 'replace' : 'push')
					),
				ClearedFilters: ({ fields, to }) =>
					$.evolve({
						limit: () => ({ field: fields[0] ?? '', values: [] }),
						filter: (state) => ({ ...state, open: false })
					})
						.run(patch(Object.fromEntries(fields.map((field) => [field, undefined]))))
						.run(Focus.make({ ref: FilterOpener.at(to) }).pipe(Command.asNoop)),
				PickedSort: ({ sort }) =>
					$.run(patch({ sort: sort === startIn($.props) ? undefined : sort })),
				PickedPageSize: ({ size: choice }) =>
					within
						? $.run(patch({ page_size: choice }))
						: $.emit(PageEvents.Chose({ key: pageSizeKey, choice })).run(
								patch({ page_size: undefined })
							),
				OpenedColumns: ({ open }) => $.evolve({ columns: () => open }),
				ChoseColumns: ({ choice }) => $.emit(PageEvents.Chose({ key: columnsKey, choice })),
				MovedPage: ({ page, cursor }) => $.run(patch({ page, cursor: cursor ?? undefined })),
				RefusedCursor: () => $.run(patch({}, 'replace')),
				EmptiedPage: ({ position: { page, cursor } }) =>
					$.run(patch({ page, cursor: cursor ?? undefined }, 'replace')),
				PickedAction: ({ action, row, index }) =>
					$.evolve({ acted: () => ({ id: row.record.id, row: index, landed: false }) }).emit(
						action === kit.update?.actionName
							? PageEvents.OpenedForm({ id: row.record.id })
							: PageEvents.Asked({ action, row })
					),
				PickedAlone: ({ action }) => $.emit(PageEvents.Asked({ action, row: null })),
				PickedRow: (picked) =>
					$.evolve({
						selection: (selection) => rowPicked(selection, pageOfRows($.props, $.queries), picked)
					}),
				PickedPage: ({ ticked }) =>
					$.evolve({
						selection: (selection) =>
							selection.everything
								? selection
								: pagePicked(selection, pageOfRows($.props, $.queries), ticked)
					}),
				PickedEverything: () => $.evolve({ selection: allOf }).run(focusBox),
				ClearedSelection: () => $.evolve({ selection: cleared }).run(focusBox),
				FollowedRows: () => {
					const before = $.model.selection;
					const selection = followedIn(before, $.props, $.queries);
					const next = $.evolve({ selection: () => selection });
					return isEmptied(before, selection)
						? next.run(FocusInPlaceIfLost.make({ ref: heading }).pipe(Command.asNoop))
						: next;
				},
				PickedForMany: ({ action }) => {
					const { rows } = pageOfRows($.props, $.queries);
					const total = totalIn($.queries.total);
					const many = manyOf($.model.selection, listingIn($.props), total, rows);
					return $.emit(PageEvents.Asked({ action, row: null, many }));
				},
				PressedExport: () =>
					$.emit(
						PageEvents.Exported({
							columns: exportedIn($.props),
							listing: listingIn($.props),
							total: totalIn($.queries.total) ?? null
						})
					),
				ClickedNew: () => $.emit(PageEvents.OpenedForm({ id: null })),
				AskedAgain: ({ resource }) => $.run(RefreshRows.make({ resource }).pipe(Command.asNoop)),
				Landed: () => {
					const next = rowAfter($.model.acted, $.queries.page, $.props.saved);
					return $.evolve({
						limit: () => null,
						acted: (acted) => (next ? null : acted && { ...acted, landed: true })
					}).run(
						FocusIfLost.make({
							ref: next ? RowLink.at(rowLink(noun, next)) : heading
						}).pipe(Command.asNoop)
					);
				},
				ChangedPhone: ({ phone }) => $.evolve({ phone: () => phone }),
				Edited: ({ act }) => {
					const editors = editorsFor($.props.person);
					if (!editors) return $.model;
					const listed = listedIn($.props, $.queries);
					const { cells } = $.reads;
					const next = editors.update($.model.edits, act, listed, { cells, routes, on: edited });
					const { edits, page, form, sends, commands } = next;
					const step = $.evolve({ edits: () => edits }).run(
						...commands,
						...(page ? [patch({ page: page.page, cursor: page.cursor ?? undefined })] : [])
					);
					const sent = sends ? step.send(TypedCells, sends) : step;
					return form === undefined ? sent : sent.emit(PageEvents.OpenedForm({ id: form }));
				}
			});
		},
		subscriptions: ({
			model: { isRead, typing, acted, limit, filter, selection },
			props,
			queries
		}) => {
			const { saved } = props;
			const position = positionIn(props);
			const page = Option.getOrUndefined(AsyncResult.value(pageAfter(queries.page, saved)));
			const next = selects(props.person) ? followedIn(selection, props, queries) : selection;
			return [
				props.letters &&
					needsButton(entriesOf(kit, filtersIn(props))) &&
					HtmlSubscription.shortcuts(
						[FILTER_KEY, FILTER_KEY.toLowerCase()].map((key) => ({
							key,
							message: ListMessage.MovedFilter({
								state: openedBy(filter, null, openerId('', null), chosenIn(props))
							})
						}))
					),
				!isRead &&
					!AsyncResult.isInitial(queries.page) &&
					Subscription.make('read', null, () => Stream.succeed(ListMessage.ReadFirst())),
				next !== selection &&
					Subscription.make('followed', JSON.stringify(next), () =>
						Stream.succeed(ListMessage.FollowedRows())
					),
				typing !== null &&
					Subscription.make('typing', typing, (text) =>
						Stream.fromEffect(
							Effect.as(Effect.sleep('300 millis'), ListMessage.PausedTyping({ text }))
						)
					),
				position.page > 1 &&
					page?.entries.length === 0 &&
					Subscription.make('emptied', position.page, () =>
						Stream.succeed(ListMessage.EmptiedPage({ position: pageBefore(position, page) }))
					),
				acted?.landed &&
					rowAfter(acted, queries.page, saved) &&
					Subscription.make('lost', acted.id, () => Stream.succeed(ListMessage.Landed())),
				limit &&
					page &&
					isAsked(limit, addressOf(props)) &&
					Subscription.make('limited', limit.field, () => Stream.succeed(ListMessage.Landed())),
				isEditedInList(kit, props.person) &&
					HtmlSubscription.onMediaQuery(ON_A_PHONE, (phone) => ListMessage.ChangedPhone({ phone }))
			];
		},
		head: ({ props }) =>
			props.within
				? []
				: [Head.title(sideIn(props) === 'archived' ? archivedTitle(kit) : kit.title)],
		view: (h, model) => {
			const { typing, columns, selection: kept, edits, phone } = model;
			const { person, saved, available, within } = h.props;
			const address = addressOf(h.props);
			const refusal = refusalIn(h.queries.page);
			const denial = `You do not have the right to see ${noun.other}.`;
			if (!within && (refusal === 'Denied' || !kit.mayOpen(person, 'list')))
				return message(h, Heading, kit.title, denial);

			const seen = kit.seenBy(person);
			const shown = shownIn(h.props);
			const listing = listingOf(seen, address);
			const { search, sort } = listing;
			const side = sideIn(h.props);
			const chosen = chosenIn(h.props);
			const filters = filtersIn(h.props);
			const create = available && kit.createOffer(available);
			const alone = available ? kit.aloneOffers(available) : [];
			const names = Object.fromEntries(
				namedIn(h.props).map(({ field, value }, index) => {
					const result = h.queries.named[index]?.result;
					const page = result && Option.getOrUndefined(AsyncResult.value(result));
					const [entry] = (page?.entries ?? [])
						.flatMap((row) =>
							entriesIn({
								value: valuesOf(row.record)[field] as string,
								label: labelsOf(row)[field] ?? ''
							})
						)
						.filter(({ id }) => id === value);
					return [nameKey(field, value), entry?.name ?? (page ? String(value) : '')];
				})
			);
			const searches = side ? `${side} ${noun.other}` : noun.other;
			const unfound = side === 'archived' ? searches : noun.other;
			const sides =
				side !== undefined &&
				sideLinks(h, {
					side,
					label: kit.title,
					countOf: (each) => {
						const counted = h.queries[each];
						return refusalIn(counted) ? undefined : totalIn(counted);
					},
					hrefOf: (each) => sideHref(h.props, each),
					onPick: (each) => ListMessage.PickedSide({ side: each })
				});
			const failed = AsyncResult.fail<unknown, Page<TableRow>>(refusal);
			const mayCreate =
				side !== 'archived' &&
				kit.mayCreate(person) &&
				(!within || (kit.create !== undefined && within.through in kit.inputs(kit.create)));
			const countIn = (result: typeof h.queries.total) =>
				Option.map(AsyncResult.value(result), ({ count }) => count);
			const total = countIn(h.queries.total);
			const offersMany = kit.manyUnder(person, listing.filters);
			const isServed = Option.getOrUndefined(AsyncResult.value(h.queries.served))?.runs !== false;
			const selection = kept.under === underOf(h.props) ? kept : cleared(kept);
			const known = Option.getOrUndefined(total);
			const closed = exportClosed(h.props.exporting, known);
			const count = countOf(selection, known);
			const isTicked = new Set(selection.ticked.map(({ id }) => id));
			const { everything, refused } = selection;
			const all = `Select all ${(known ?? 0).toLocaleString('en')}`;
			const chosenNoun = count === 1 ? records.one : records.other;
			const selected = kit.selectsAll
				? `${count.toLocaleString('en')} of ${Math.max(count, known ?? 0).toLocaleString('en')} ${noun.other} selected`
				: `${count.toLocaleString('en')} ${chosenNoun} selected`;
			const selecting = offersMany.length > 0 &&
				isServed && {
					list: listOf(h.props),
					count,
					text: refused ? REFUSED : selected,
					closed: everything,
					isTicked: (row: TableRow) => {
						const id = kit.recordIn(row);
						return id === undefined ? undefined : everything || isTicked.has(id);
					},
					nameOf: (row: TableRow) => kit.titleOf(row, person),
					onRow: (row: TableRow, range: boolean) => ListMessage.PickedRow({ row: row.id, range }),
					onPage: (ticked: boolean) => ListMessage.PickedPage({ ticked }),
					buttons: [
						kit.selectsAll &&
							!everything &&
							known !== undefined &&
							known > count &&
							Button(h, {
								variant: 'ghost',
								size: 'sm',
								class: 'px-2',
								onPress: ListMessage.PickedEverything()
							})
								.key('everything')
								.children(refused ? `${all} instead` : all),
						Button(h, {
							variant: 'ghost',
							size: 'sm',
							class: 'px-2',
							onPress: ListMessage.ClearedSelection()
						})
							.key('clear')
							.attr('aria-label', 'Clear the selection')
							.children('Clear')
					]
				};
			const editors = editorsFor(person)?.view(
				h,
				edits,
				listedIn(h.props, h.queries),
				h.reads.cells,
				edited
			);
			const page = pageAfter(h.queries.page, saved);
			const buttons = [
				...(within
					? []
					: kit.links.map((link) =>
							Anchor(h, link)
								.key(`link ${link.title}`)
								.class(buttonClass({ variant: 'outline', size: 'default' }))
								.children(anchorLabel(h, link.title, link))
						)),
				selecting &&
					count > 0 &&
					h.div
						.key('many')
						.class('contents')
						.children(
							DropdownMenu(h, {
								key: 'many',
								props: {
									label: `Actions for ${count.toLocaleString('en')} selected ${chosenNoun}`,
									text: 'Actions',
									variant: 'outline',
									size: within ? 'sm' : 'default',
									items: offersMany.map((action) => ({
										value: action.actionName,
										label: titleOfMany(action, records, count),
										danger: action.danger
									}))
								},
								onEmit: {
									Opened: () => undefined,
									Picked: ({ value }) => ListMessage.PickedForMany({ action: value })
								}
							})
						),
				(available ? alone.length > 0 : kit.aloneFor(person).length > 0) &&
					h.div
						.key('alone')
						.class(available ? 'contents' : 'invisible contents')
						.children(
							DropdownMenu(h, {
								key: 'alone',
								props: {
									label: 'Actions',
									variant: 'outline',
									size: 'icon',
									items: alone.map(itemOf)
								},
								onEmit: {
									Opened: () => undefined,
									Picked: ({ value }) => ListMessage.PickedAlone({ action: value })
								}
							})
						),
				kit.mayExport(person) &&
					Button(h, {
						variant: 'outline',
						size: within ? 'sm' : 'default',
						...(closed !== undefined && { props: BLOCKED }),
						onPress: ListMessage.PressedExport()
					})
						.key('export')
						.attrs({
							title: closed,
							'aria-label': [
								'Export',
								known?.toLocaleString('en'),
								known === 1 ? noun.one : noun.other
							]
								.filter(Boolean)
								.join(' ')
						})
						.children(
							Icon(h, DownloadIcon),
							h.span.class('max-md:sr-only').children('Export'),
							known !== undefined &&
								h.span.class('tabular-nums').children(known.toLocaleString('en'))
						),
				...(within
					? []
					: [
							Button(h, {
								variant: 'outline',
								size: 'default',
								class: 'max-md:w-9 max-md:px-0 aria-expanded:bg-muted',
								onPress: ListMessage.OpenedColumns({ open: !columns })
							})
								.key('columns')
								.attrs({
									'aria-haspopup': 'dialog',
									'aria-expanded': `${columns ?? false}`,
									'aria-controls': columns ? COLUMNS_POPUP : undefined
								})
								.children(
									Icon(h, Columns3Icon),
									h.span.class('max-md:sr-only').children('Columns')
								),
							columns !== null &&
								ColumnsPopup(h, {
									key: 'popup',
									props: {
										open: columns,
										person,
										kept: columnsIn(h.props.kept, name),
										shown
									},
									onEmit: {
										Chose: ({ choice }) => ListMessage.ChoseColumns({ choice }),
										Closed: () => ListMessage.OpenedColumns({ open: false })
									},
									fallback: ({ _tag }) => popupFallback(h, 'The columns', _tag === 'Failure')
								})
						]),
				mayCreate &&
					(!available || create) &&
					Button(h, {
						variant: within ? 'outline' : 'default',
						size: within ? 'sm' : 'default',
						class: create ? '' : 'invisible',
						...(create?.reason !== undefined && { props: BLOCKED }),
						onPress: ListMessage.ClickedNew()
					})
						.attr('title', create?.reason)
						.children(Icon(h, PlusIcon), `New ${noun.one}`)
			];
			return h.div
				.class(
					within
						? 'contents'
						: 'flex flex-col gap-6 px-4 py-4 md:max-h-[max(100%,33rem)] md:py-6 lg:px-6 xl:px-8 2xl:px-16'
				)
				.children(
					within
						? h.div.class('flex min-h-8 items-center justify-end gap-2').children(
								!sides &&
									h.span.class('mr-auto text-sm text-muted-foreground tabular-nums').children(
										Option.match(total, {
											onNone: () => '',
											onSome: (count) => count.toLocaleString('en')
										})
									),
								buttons
							)
						: listIntro(h, Heading, kit, person),
					sides && (within ? h.div.class('col-span-full').children(sides) : sides),
					PagedTable(h, {
						within: within !== undefined,
						noun,
						columns: columnsFor(person, shown, {
							side,
							results: h.queries as object as Results
						}),
						start: columnsFor(person, startFor(person, within?.through), { side }),
						page: refusal
							? failed
							: AsyncResult.map(page, (page) => ({
									...page,
									entries: editors?.rows ?? page.entries
								})),
						editors,
						pencils: side !== 'archived' && {
							areShown: phone,
							of: pencilsIn(h, kit, person, editors?.starts)
						},
						position: positionIn(h.props),
						pageSize: address.page_size,
						pageSizes: within ? PageSize.literals : PAGE_SIZES,
						search: seen.search.length === 0 ? undefined : (typing ?? address.search),
						sort: `${sort.by}.${sort.descending ? 'desc' : 'asc'}`,
						defaultSort: startIn(h.props),
						total,
						expectedTotal: countIn(h.queries.expectedTotal),
						lastCursor: AsyncResult.value(h.queries.lastPage),
						filters:
							(filters.length > 0 || Object.keys(chosen).length > 0 || side === null) &&
							filterBar(h, {
								kit,
								list: listOf(h.props),
								fields: filters,
								chosen,
								names,
								state: model.filter,
								shortcut: h.props.letters,
								total: known,
								others:
									side === null &&
									Button(h, {
										variant: 'outline',
										size: 'default',
										class: 'font-normal max-md:h-10',
										onPress: ListMessage.PickedLimit({ field: ARCHIVED, values: [] })
									})
										.key('sides')
										.attr('aria-label', 'Remove the filter Active and archived')
										.children('Active and archived', Icon(h, XIcon, 'text-muted-foreground')),
								Popup: FilterPopup,
								onState: (state) => ListMessage.MovedFilter({ state }),
								onChange: (field, values) => ListMessage.ChangedFilter({ field, values }),
								onRemove: (fields, to) => ListMessage.ClearedFilters({ fields, to })
							}),
						searches,
						empty: emptyLens(h, kit, unfound) ?? `No ${unfound}.`,
						narrowed: search !== '' || Object.keys(chosen).length > 0,
						notice: noticeOn('The list', h.queries.page, saved),
						failure:
							refusal &&
							(refusal === 'Denied'
								? denial
								: h.span.children(
										`The server refuses this list of ${noun.other}. `,
										Button(h, {
											variant: 'ghost',
											size: 'sm',
											class: 'px-2 text-foreground',
											onPress: ListMessage.AskedAgain({ resource: resourceName })
										}).children('Try again')
									)),
						href: (row) => {
							const id = kit.recordIn(row);
							return id === undefined ? undefined : kit.recordHref(id);
						},
						toolbar: within ? [] : buttons,
						selecting: selecting || undefined,
						actions:
							offersMenu(person, within?.through) &&
							((row, index) => {
								const narrowings = narrowingsOn(row, h.props);
								return RowMenu(h, {
									key: `actions-${row.id}`,
									row,
									person,
									saved,
									others: narrowings.map(({ label }, index) => ({
										value: `${ONLY}${index}`,
										label,
										danger: false
									})),
									onPicked: (value) => {
										const picked = narrowings.find((_, index) => value === `${ONLY}${index}`);
										return ListMessage.PickedLimit({
											field: picked?.field ?? '',
											values: picked?.values ?? []
										});
									},
									onAction: (action, row) => ListMessage.PickedAction({ action, row, index })
								});
							}),
						onAgain: (resource) => ListMessage.AskedAgain({ resource }),
						onSearch: (text) => ListMessage.Typed({ text }),
						onSort: (sort) => ListMessage.PickedSort({ sort }),
						onPageSize: (size) => ListMessage.PickedPageSize({ size }),
						onMove: (position) => ListMessage.MovedPage(position)
					})
				);
		}
	});

	return {
		ListPage,
		ListAhead,
		RecordList: ListPage,
		widthFor: (person: string, through: string) =>
			widthOf(columnsFor(person, startFor(person, through)), {
				actions: offersMenu(person, through),
				ticks: selects(person)
			})
	};
};
