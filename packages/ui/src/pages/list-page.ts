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
	ChartColumnIcon,
	ClippedText,
	Columns3Icon,
	DownloadIcon,
	DropdownMenu,
	Icon,
	PlusIcon,
	successToast,
	ToastProvider,
	UploadIcon,
	XIcon
} from '#repo/components/internal';
import {
	ALL_ROWS,
	ARCHIVED_AT,
	askedIn,
	filterableIn,
	idsIn,
	LIST_PLACE,
	listingOf,
	PAGE_SIZES,
	PageSize,
	refusalText,
	SIZES,
	SAVED_VIEW,
	SavedView,
	startOrder,
	USUAL_SIZE,
	Waiting,
	type ListAddress as Address,
	type AnyAction,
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
import { AT_WORK } from '../resource/still.ts';
import { RefreshWaiting } from '../resource/waiting.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import { lateOrder, loadOrder, Move } from '../table/late-order.ts';
import { KeptLong, lateLong, loadLong, Seen, type Long } from '../table/late-long.ts';
import {
	FIRST_PAGE,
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
	importTitle,
	withTrends,
	type Kit
} from './kit.ts';
import { exportClosed } from './exporting.ts';
import { popupFallback } from './fallbacks.ts';
import { lateViews } from './late-views.ts';
import { emptyLens, listIntro } from './list-intro.ts';
import { BLOCKED, COLUMNS_POPUP, itemOf, message, noticeOn, twoLines } from './parts.ts';
import { Columns, columnsIn, columnsOf, Kept, numbersKeyOf, pageSizeOf } from './person-store.ts';
import { rowTrendColumn, rowTrendQueries, trendResults, type Results } from './row-trends.ts';
import { partAs, partOf, prefixOf, RouteValue, type AnyRoutes } from './routes.ts';
import { rowMenuOf } from './row-menu.ts';
import { NO_RIGHT, NOT_ACCEPTED } from './refusals.ts';
import { SavedChange } from './saved.ts';
import { NEW_KEY } from './search-keys.ts';
import {
	allOf,
	boxFor,
	cleared,
	EndedRun,
	exceptIn,
	followed,
	isEmptied,
	isNone,
	isTickedIn,
	Many,
	NOTHING,
	rowPicked,
	Selection,
	type InSight,
	type PageOfRows
} from './selection.ts';

const Alone = Schema.Json as unknown as Schema.Codec<AvailableAlone<AnyResource>, unknown>;

export const ListProps = Schema.Struct({
	route: RouteValue,
	saved: Schema.Array(SavedChange),
	landings: Schema.Int,
	person: Schema.String,
	kept: Kept,
	views: Schema.optional(Kept),
	letters: Schema.Boolean,
	available: Schema.NullOr(Alone),
	ended: Schema.Array(EndedRun),
	exporting: Schema.Boolean,
	waiting: Schema.optional(Schema.Array(Waiting))
});

const RowsProps = Schema.Struct({
	...ListProps.fields,
	within: Schema.optional(
		Schema.Struct({
			list: Schema.String,
			through: Schema.String,
			id: Schema.String,
			archived: Schema.Boolean
		})
	)
});
type RowsProps = typeof RowsProps.Type;

export const ListHeading = Html.ref('ListHeading', 'button');

const Limit = Schema.Struct({ field: Schema.String, values: Schema.Array(Schema.Unknown) });

const Shows = Schema.Struct(
	Struct.pick(SavedView.fields, ['search', 'filters', 'sort', 'columns'])
);
const ColumnsOnView = Schema.NullOr(Schema.Struct({ id: Schema.String, columns: Columns }));
type ColumnsOnView = typeof ColumnsOnView.Type;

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
	ChoseColumns: { choice: Schema.NullOr(Columns) },
	ArrangedView: {
		id: Schema.NullOr(Schema.String),
		choices: Kept,
		shows: Schema.NullOr(Shows)
	},
	ResetView: {},
	LeftView: {},
	MovedLong: { view: Seen },
	MovedPage: { page: Schema.Int, cursor: Schema.NullOr(Schema.String) },
	RefusedCursor: {},
	Counted: { count: Schema.Int },
	EmptiedPage: { position: Position },
	PickedAction: { action: Schema.String, row: AnyRow, index: Schema.Int },
	PickedAlone: { action: Schema.String },
	PickedRow: { row: Schema.String, range: Schema.Boolean },
	PickedAll: {},
	FollowedRows: {},
	PickedForMany: { action: Schema.String, many: Many },
	ClickedNew: {},
	PressedExport: {},
	AskedAgain: { resource: Schema.String },
	Landed: {},
	Edited: { act: AnyAct },
	ChangedPhone: { phone: Schema.Boolean },
	ChangedWide: { wide: Schema.Boolean },
	ToggledNumbers: { open: Schema.NullOr(Schema.Boolean) },
	OrderCame: {},
	Moved: Move.fields,
	AnsweredMove: { savedAt: Schema.NullOr(Schema.Number), refusal: Schema.String },
	SettledMove: {},
	AskedMoveTo: { row: AnyRow, number: Schema.Int },
	ClosedMoveTo: {},
	SettledMoveTo: {}
});

const MoveTo = Schema.Struct({
	open: Schema.Boolean,
	id: Schema.String,
	name: Schema.String,
	number: Schema.Int
});

const Acted = Schema.Struct({ id: Schema.String, row: Schema.Int, landed: Schema.Boolean });

const ONLY = 'only ';
const MOVE_TO = 'move to';
const UNANSWERED_MOVE = 'No answer from the server. The list shows what it has.';
const BESIDE = '(min-width: 1100px)';

const isAsked = ({ field, values }: typeof Limit.Type, address: object) =>
	JSON.stringify(valuesOf(address)[field] ?? []) === JSON.stringify(values);

const headerWidth = (title: string, sorts: boolean) => title.length * 8 + (sorts ? 48 : 16);

interface TableRow extends AnyRow {
	readonly id: string;
	readonly readAt?: number;
}

export const listPageOf = (kit: Kit, routes: AnyRoutes) => {
	const { resource, queries, noun } = kit;
	const { resourceName, lens } = resource;
	const RowMenu = rowMenuOf(kit);
	const name = lens?.lensId ?? resourceName;
	const Heading = Html.ref(`${name}Heading`, 'h1');
	const ColumnsPopup = Component.lazy('Columns', () =>
		import('./columns.ts').then(({ columnsPopupOf }) => columnsPopupOf(kit))
	);

	const SelectedMenu = Component.lazy('SelectedMenu', () =>
		import('./selected.ts').then(({ selectedOf }) => selectedOf(kit).Menu)
	);
	const SelectedFoot = Component.lazy('SelectedFoot', () =>
		import('./selected.ts').then(({ selectedOf }) => selectedOf(kit).Foot)
	);

	const Numbers = Component.lazy('Numbers', () =>
		import('./numbers.ts').then(({ numbersOf }) => numbersOf(kit, routes, 'list'))
	);
	const hasNumbers = ({ person, within }: RowsProps) =>
		!within && kit.numbersFor(person, 'list').length > 0;

	const MoveToDialog = Component.lazy('MoveTo', () =>
		import('./move-to.ts').then(({ moveToOf }) => moveToOf(kit))
	);

	const FilterPopup = latePopup(kit);

	type PageResult = Query.Result<typeof queries.ReadPage>;
	interface Queried {
		readonly page: PageResult;
		readonly neighbours: ReadonlyArray<{ readonly result: PageResult }>;
		readonly total: Query.Result<typeof queries.CountRecords>;
		readonly without: Query.Result<typeof queries.CountRecords>;
		readonly lastPage: Query.Result<typeof queries.FindLastPage>;
		readonly long?: Long;
		readonly follows?: string | undefined;
	}

	const prefixIn = ({ within }: RowsProps) => (within ? prefixOf(within.list) : '');

	const [columnsKey, pageSizeKey] = [columnsOf(name), pageSizeOf(name)];
	const numbersKey = numbersKeyOf(name);
	const choseNumbers = (open: boolean | null) =>
		PageEvents.Chose({ key: numbersKey, choice: open ? 1 : 0 });
	const usualSize = ({ kept }: RowsProps) =>
		SIZES.find((size) => size === kept[pageSizeKey]) ?? USUAL_SIZE;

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

	const longUnder = (props: RowsProps) =>
		addressOf(props).page_size === ALL_ROWS && positionIn(props).page === 1
			? JSON.stringify([listingIn(props).sort, underOf(props)])
			: '';

	const longIn = (props: RowsProps, { long }: { readonly long: Long | null }) =>
		long?.under === longUnder(props) ? long : null;

	const readNow = (
		props: RowsProps,
		{ long }: { readonly long: Long | null },
		queries: Queried
	): Queried => {
		const under = longUnder(props);
		const rows = under && lateLong()?.longRows(under, long, queries);
		return rows ? { ...rows, without: queries.without } : queries;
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

	const namedIn = (props: RowsProps) => {
		const chosen = chosenIn(props);
		const inView = Object.entries(viewing(props, null).viewed?.saves ?? {}).map(
			([field, values]) =>
				[field, values.filter((value) => !chosen[field]?.includes(value as never))] as const
		);
		return [...Object.entries(chosen), ...inView].flatMap(([field, values]) =>
			kit.field(field).relation
				? values.flatMap((value) => (value === null ? [] : [{ field, value }]))
				: []
		);
	};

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
			entries: page.entries.flatMap((row): readonly TableRow[] => {
				const now = kit.afterSaved(row, changes);
				if (!now) return [];
				return 'id' in now ? [now as TableRow] : [{ ...now, id: now.record.id }];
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

	const fieldsFor = (person: string, through = '') => {
		const { end } = kit.peerOf(through) ?? {};
		const others = kit.seenBy(person).list.filter((id) => id !== through && id !== end);
		return end === undefined ? others : [end, ...others];
	};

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

	const viewing = (props: RowsProps, onView: ColumnsOnView) => {
		const { person, route, kept, views, within } = props;
		const having = (columns: typeof Columns.Type) => ({
			...props,
			kept: { ...kept, [columnsKey]: columns }
		});
		const viewed =
			views === undefined || within
				? undefined
				: lateViews()?.viewOn(
						kit,
						{ person, route, views },
						onView,
						columnsIn(kept, name),
						(columns) => shownIn(having(columns))
					);
		return { viewed, props: viewed?.columns ? having(viewed.columns) : props };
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
			if (trend) return rowTrendColumn(trend, trendResults(trend, results));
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
					if (own) return own(h, { value, label, record: values, now });
					const content = cell(h, {
						value: value as never,
						label,
						now,
						record: record.id,
						linked: index === 0
					});
					const second = id === resource.title ? kit.subtitleOf(row, person, shown) : '';
					return second === '' ? content : twoLines(h, content, second);
				}
			};
		});
		return stamped ? columns.toSpliced(1, 0, archivedColumn(kit, seen, person)) : columns;
	};

	const narrowableFor = (person: string, through = '') =>
		kit
			.referencesFor(person)
			.filter((field) => field !== through && field !== kit.peerOf(through)?.end);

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

	const orderFor = (props: RowsProps) => {
		const { within = null } = kit.whole.ordered ?? {};
		const { filters } = listingIn(props);
		const [side, parents] = [sideIn(props), within && valuesOf(filters)[within]];
		const isOffered =
			side !== 'archived' &&
			side !== null &&
			kit.seenBy(props.person).sorts.includes(LIST_PLACE) &&
			(within === null || (Array.isArray(parents) && parents.length === 1));
		return isOffered ? kit.moveFor(props.person) : undefined;
	};

	const isInOwnOrder = (props: RowsProps) => {
		const { by, descending } = listingIn(props).sort;
		return by === LIST_PLACE && !descending;
	};

	const sendMove = (move: AnyAction, { id, after, before }: Move) =>
		kit.queries.RunAction.make({
			action: move.actionName,
			record: { id } as never,
			typed: { after, before },
			attempt: null,
			form: 'move'
		}).pipe(
			Command.map((answer) => {
				const refused = (refusal: string) => ListMessage.AnsweredMove({ savedAt: null, refusal });
				if (answer._tag === 'Saved')
					return ListMessage.AnsweredMove({ savedAt: answer.at, refusal: '' });
				if (answer._tag === 'Denied') return refused(NO_RIGHT);
				if (answer._tag === 'Invalid') return refused(NOT_ACCEPTED);
				if (answer._tag === 'Unanswered') return refused(UNANSWERED_MOVE);
				return refused(refusalText(move, answer.rejection as never).text);
			})
		);

	const underOf = (props: RowsProps) => {
		const { search, filters } = listingIn(props);
		return JSON.stringify([search, filters]);
	};

	const listOf = ({ within }: RowsProps) => within?.list ?? '';

	const pageOfRows = (
		props: RowsProps,
		{ page, neighbours, long }: Pick<Queried, 'page' | 'neighbours' | 'long'>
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
			at: JSON.stringify([sort, take, long?.shown?.asks ?? positionIn(props).cursor]),
			rows: recordsIn(page).map(({ id, row }) => ({
				id,
				title: kit.titleOf(row, props.person),
				row: row.id
			})),
			near: new Set(neighbours.flatMap(({ result }) => recordsIn(result).map(({ row }) => row.id)))
		};
	};

	const runOf = (props: RowsProps) => {
		const { search, filters, lens = name } = listingIn(props);
		return { search, filters, ...(lens !== kit.acts.resourceName && { lens }) };
	};

	const seenIn = (props: RowsProps, queries: Queried): InSight => {
		const total = totalIn(queries.total);
		const page = Option.getOrUndefined(AsyncResult.value(pageAfter(queries.page, props.saved)));
		return {
			rows: pageOfRows(props, queries).rows,
			isWhole: page !== undefined && total !== undefined && page.entries.length >= total,
			total,
			without: kit.countsWithout() ? totalIn(queries.without) : null
		};
	};

	const followedIn = (selection: Selection, props: RowsProps, queries: Queried) => {
		const results = [queries.page, ...queries.neighbours.map(({ result }) => result)];
		const isRead = results.every((result) => AsyncResult.isSuccess(result) && !result.waiting);
		return followed(selection, {
			under: underOf(props),
			ended: props.ended.filter(
				({ shown }) => shown === null || shown === (sideOf(listingIn(props).filters) ?? 'any')
			),
			page: isRead ? pageOfRows(props, queries) : undefined,
			seen: seenIn(props, queries)
		});
	};

	const editorsFor = editorsIn(kit);
	const edited = (act: typeof AnyAct.Type) => ListMessage.Edited({ act });

	const listedIn = (props: RowsProps, queries: Queried) => {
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
			long: queries.long,
			rows: page?.entries,
			fields: shownIn(props),
			near,
			narrows: (field: string) =>
				narrowing.includes(field) || (search !== '' && seen.search.includes(field)),
			saved,
			isSettled:
				results.every((result) => AsyncResult.isSuccess(result) && !result.waiting) &&
				changesAfter(saved, queries.page).length === 0,
			first: (position.page - 1) * listingIn(props).take + 1,
			total: totalIn(queries.total),
			previous: page && position.page > 1 ? pageBefore(position, page) : undefined,
			next: page?.next ? { page: position.page + 1, cursor: page.next } : undefined
		};
	};

	const mayCreate = (props: RowsProps) => {
		const { person, within } = props;
		return (
			sideIn(props) !== 'archived' &&
			kit.mayCreate(person) &&
			!(resource.between && within?.archived) &&
			(!within || (kit.create !== undefined && within.through in kit.inputs(kit.create)))
		);
	};

	const takesNew = (props: RowsProps) => {
		const offer = props.available && mayCreate(props) && kit.createOffer(props.available);
		return offer ? offer.reason === undefined : false;
	};

	const totalIn = (result: Query.Result<typeof queries.CountRecords>) =>
		Option.getOrUndefined(AsyncResult.value(result))?.count;

	const pageAt = (props: RowsProps) =>
		kit.mayOpen(props.person, 'list')
			? { listing: listingIn(props), cursor: positionIn(props).cursor }
			: undefined;

	const neighboursOf = (props: RowsProps, shown: PageResult, long: Long | null = null) => {
		const position = positionIn(props);
		const page = Option.getOrUndefined(AsyncResult.value(shown));
		const next = page?.places && longUnder(props) ? null : page?.next;
		const cursors = long?.asks ?? [
			...(page && position.page > 1 ? [pageBefore(position, page).cursor] : []),
			...(next ? [next] : [])
		];
		return cursors.map((cursor) => ({ listing: listingIn(props), cursor }));
	};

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

	interface TrendsAt {
		readonly props: RowsProps;
		readonly model: { readonly long: Long | null; readonly onView: ColumnsOnView };
		readonly queries: Queried;
	}

	const trendQueries = rowTrendQueries(
		kit.trends,
		({ props, model }) => trendsIn(viewing(props, model.onView).props),
		({ props, model, queries }: TrendsAt) =>
			(
				longIn(props, model)?.shown?.parts ?? [
					Option.getOrUndefined(AsyncResult.value(queries.page))?.entries ?? []
				]
			).map((rows) => rows.map(({ record }) => record.id))
	) as unknown as Record<never, never>;

	const ListPage = Html.component({
		name: `${name}List`,
		props: RowsProps,
		model: Schema.Struct({
			isRead: Schema.Boolean,
			counted: Schema.NullOr(Schema.Struct({ under: Schema.String, count: Schema.Int })),
			typing: Schema.NullOr(Schema.String),
			acted: Schema.NullOr(Acted),
			limit: Schema.NullOr(Limit),
			columns: Schema.NullOr(Schema.Boolean),
			onView: ColumnsOnView,
			filter: FilterState,
			selection: Selection,
			edits: KeptEdits,
			long: KeptLong,
			phone: Schema.Boolean,
			wide: Schema.NullOr(Schema.Boolean),
			numbers: Schema.NullOr(Schema.Boolean),
			isMovable: Schema.Boolean,
			moves: Schema.Array(Move),
			moveTo: Schema.NullOr(MoveTo),
			refusedMove: Schema.String
		}),
		reads: { cells: { provider: TypedCells, optional: true } },
		restore: (model) => ({
			...model,
			edits: null,
			long: null,
			numbers: null,
			isMovable: false,
			moves: [],
			moveTo: null,
			refusedMove: ''
		}),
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
				args: ({ props, model, queries }) => neighboursOf(props, queries.page, longIn(props, model))
			},
			named: {
				queryMany: queries.ReadPage,
				args: ({ props }) => (kit.mayOpen(props.person, 'list') ? namesIn(props) : [])
			},
			total: {
				query: queries.CountRecords,
				args: ({ props }) => filteredIn(props),
				onChange: (result) => {
					const count = lens?.waits ? totalIn(result) : undefined;
					return count === undefined ? undefined : ListMessage.Counted({ count });
				}
			},
			without: {
				query: queries.CountRecords,
				args: ({ props, model: { selection } }) => {
					const asked = filteredIn(props);
					const except = selection.under === underOf(props) ? exceptIn(selection) : [];
					return asked && kit.countsWithout() && except.length > 0
						? { ...asked, except }
						: undefined;
				},
				dropPrevious: true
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
			counted: null,
			typing: null,
			acted: null,
			limit: null,
			columns: null,
			onView: null,
			filter: CLOSED,
			selection: { ...NOTHING, under: underOf(props) },
			edits: null,
			long: null,
			phone: false,
			wide: null,
			numbers: null,
			isMovable: false,
			moves: [],
			moveTo: null,
			refusedMove: ''
		}),
		onPropsChange: ({ landings, route }, previous) => {
			if (landings !== previous.landings) return ListMessage.Landed();
			return route.search[SAVED_VIEW] === previous.route.search[SAVED_VIEW]
				? undefined
				: ListMessage.LeftView();
		},
		update: ($, message) => {
			const { route, within } = $.props;
			const now = () => readNow($.props, $.model, $.queries);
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
				ChoseColumns: ({ choice }) => {
					const { viewed } = viewing($.props, $.model.onView);
					return viewed?.columns
						? $.evolve({ onView: () => viewed.changedTo(choice) })
						: $.emit(PageEvents.Chose({ key: columnsKey, choice }));
				},
				ArrangedView: ({ id, choices, shows }) => {
					const next = $.emit(
						...Object.entries(choices).map(([key, choice]) => PageEvents.Chose({ key, choice }))
					);
					const { page, cursor } = positionIn($.props);
					return id === null
						? next
						: next.evolve({ onView: () => null }).run(
								patch(
									shows
										? {
												...lateViews()?.addressOf(kit.seenBy($.props.person), shows),
												[SAVED_VIEW]: id
											}
										: { page, cursor: cursor ?? undefined, [SAVED_VIEW]: id },
									'replace'
								)
							);
				},
				ResetView: () =>
					$.evolve({ onView: () => null }).run(
						patch(viewing($.props, $.model.onView).viewed?.back ?? {})
					),
				LeftView: () => $.evolve({ onView: () => null }),
				MovedPage: ({ page, cursor }) => $.run(patch({ page, cursor: cursor ?? undefined })),
				MovedLong: ({ view }) => $.set(lateLong()?.longMoved($.model, now(), view) ?? $.model),
				RefusedCursor: () => $.run(patch({}, 'replace')),
				Counted: ({ count }) => {
					const [was, under] = [$.model.counted, underOf($.props)];
					const next = $.evolve({ counted: () => ({ under, count }) });
					return was?.under === under && was.count !== count
						? next.run(RefreshWaiting.make().pipe(Command.asNoop))
						: next;
				},
				EmptiedPage: ({ position: { page, cursor } }) =>
					$.run(patch({ page, cursor: cursor ?? undefined }, 'replace')),
				PickedAction: ({ action, row, index }) =>
					$.evolve({ acted: () => ({ id: row.record.id, row: index, landed: false }) }).emit(
						kit.askedFor(action, row)
					),
				PickedAlone: ({ action }) => $.emit(PageEvents.Asked({ action, row: null })),
				PickedRow: (picked) =>
					$.evolve({
						selection: (selection) => rowPicked(selection, pageOfRows($.props, now()), picked)
					}),
				PickedAll: () =>
					$.evolve({
						selection: (selection) =>
							isNone(selection, seenIn($.props, now())) ? allOf(selection) : cleared(selection)
					}),
				FollowedRows: () => {
					const before = $.model.selection;
					const selection = followedIn(before, $.props, now());
					const next = $.evolve({ selection: () => selection });
					return isEmptied(before, selection)
						? next.run(FocusInPlaceIfLost.make({ ref: heading }).pipe(Command.asNoop))
						: next;
				},
				PickedForMany: ({ action, many }) => $.emit(PageEvents.Asked({ action, row: null, many })),
				PressedExport: () =>
					$.emit(
						PageEvents.Exported({
							asked: {
								person: $.props.person,
								columns: columnsFor(
									$.props.person,
									shownIn(viewing($.props, $.model.onView).props),
									{
										side: sideIn($.props) ?? null
									}
								).map(({ id }) => id),
								listing: listingIn($.props),
								total: totalIn($.queries.total) ?? null
							}
						})
					),
				ClickedNew: () => $.emit(PageEvents.OpenedForm({ id: null })),
				AskedAgain: ({ resource }) => $.run(RefreshRows.make({ resource }).pipe(Command.asNoop)),
				Landed: () => {
					const next = rowAfter($.model.acted, now().page, $.props.saved);
					return $.evolve({
						limit: () => null,
						acted: (acted) => (next ? null : acted && { ...acted, landed: true })
					}).run(
						FocusIfLost.make({
							ref: next
								? RowLink.at(rowLink(kit.peerOf(within?.through ?? '')?.noun ?? noun, next))
								: heading
						}).pipe(Command.asNoop)
					);
				},
				ChangedPhone: ({ phone }) => $.evolve({ phone: () => phone }),
				ChangedWide: ({ wide }) => {
					const isAwaited = $.model.wide === null && $.model.numbers !== null;
					const next = $.evolve({
						wide: () => wide,
						numbers: () => (isAwaited && !wide ? true : null)
					});
					return isAwaited && wide ? next.emit(choseNumbers($.model.numbers)) : next;
				},
				ToggledNumbers: ({ open }) =>
					$.model.wide ? $.emit(choseNumbers(open)) : $.evolve({ numbers: () => open }),
				OrderCame: () => $.evolve({ isMovable: () => true }),
				Moved: (moved) => {
					const move = orderFor($.props);
					if (!move) return $.model;
					const next = $.evolve({
						moves: (moves) => [...moves, moved],
						moveTo: (moveTo) => moveTo && { ...moveTo, open: false },
						refusedMove: () => ''
					});
					return $.model.moves.length === 0 ? next.run(sendMove(move, moved)) : next;
				},
				AnsweredMove: ({ savedAt, refusal }) => {
					const [sent, ...others] = $.model.moves;
					if (savedAt === null)
						return $.evolve({ moves: () => [], refusedMove: () => refusal }).run(
							RefreshRows.make({ resource: resourceName }).pipe(Command.asNoop)
						);
					if (!sent) return $.model;
					const next = $.evolve({ moves: () => [{ ...sent, savedAt }, ...others] });
					return sent.says === ''
						? next
						: next.send(ToastProvider, successToast(`moved ${sent.id}`, sent.says));
				},
				SettledMove: () => {
					const [, ...others] = $.model.moves;
					const [following] = others;
					const move = orderFor($.props);
					const next = $.evolve({ moves: () => (move ? others : []) });
					return move && following ? next.run(sendMove(move, following)) : next;
				},
				AskedMoveTo: ({ row, number }) =>
					$.evolve({
						moveTo: () => ({
							open: true,
							id: row.record.id,
							name: kit.titleOf(row, $.props.person),
							number
						})
					}),
				ClosedMoveTo: () => $.evolve({ moveTo: (moveTo) => moveTo && { ...moveTo, open: false } }),
				SettledMoveTo: () =>
					$.evolve({ moveTo: () => null }).run(
						FocusIfLost.make({ ref: heading }).pipe(Command.asNoop)
					),
				Edited: ({ act }) => {
					const editors = editorsFor($.props.person);
					if (!editors) return $.model;
					const listed = listedIn(viewing($.props, $.model.onView).props, now());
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
		subscriptions: ({ model, props, queries: asked }) => {
			const { isRead, typing, acted, limit, filter, selection, moves } = model;
			const { saved } = props;
			const queries = readNow(props, model, asked);
			const position = positionIn(props);
			const page = Option.getOrUndefined(AsyncResult.value(pageAfter(queries.page, saved)));
			const next = selects(props.person) ? followedIn(selection, props, queries) : selection;
			const openedFilter = () =>
				ListMessage.MovedFilter({
					state: openedBy(filter, null, openerId('', null), chosenIn(props))
				});
			const keys: ReadonlyArray<readonly [string, typeof ListMessage.Type]> = props.letters
				? [
						...(needsButton(entriesOf(kit, filtersIn(props)))
							? [[FILTER_KEY, openedFilter()] as const]
							: []),
						...(takesNew(props) ? [[NEW_KEY, ListMessage.ClickedNew()] as const] : [])
					]
				: [];
			return [
				keys.length > 0 &&
					HtmlSubscription.shortcuts(
						keys.flatMap(([key, message]) =>
							[key, key.toLowerCase()].map((each) => ({ key: each, message }))
						)
					),
				orderFor(props) &&
					!model.isMovable &&
					Subscription.make('order', null, () =>
						Stream.fromEffect(Effect.as(Effect.promise(loadOrder), ListMessage.OrderCame()))
					),
				moves[0]?.savedAt != null &&
					AsyncResult.isSuccess(asked.page) &&
					!asked.page.waiting &&
					changesAfter([{ id: '', at: moves[0].savedAt }], asked.page).length === 0 &&
					Subscription.make('moved', moves[0].savedAt, () =>
						Stream.succeed(ListMessage.SettledMove())
					),
				longUnder(props) !== '' &&
					Subscription.make('long', queries.follows ?? '', () =>
						Stream.fromEffect(
							Effect.as(Effect.promise(loadLong), ListMessage.MovedLong({ view: null }))
						)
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
				hasNumbers(props) &&
					HtmlSubscription.onMediaQuery(BESIDE, (wide) => ListMessage.ChangedWide({ wide })),
				isEditedInList(kit, props.person) &&
					HtmlSubscription.onMediaQuery(ON_A_PHONE, (phone) => ListMessage.ChangedPhone({ phone }))
			];
		},
		head: ({ props }) =>
			props.within
				? []
				: [Head.title(sideIn(props) === 'archived' ? archivedTitle(kit) : kit.title)],
		view: (h, model) => {
			const { typing, columns, selection: kept, edits, phone, wide, numbers } = model;
			const { moves, moveTo, refusedMove } = model;
			const queries = readNow(h.props, model, h.queries);
			const { long } = queries;
			const { person, saved, available, within, waiting } = h.props;
			const peer = within && kit.peerOf(within.through);
			const { noun } = peer ?? kit;
			const address = addressOf(h.props);
			const refusal = refusalIn(h.queries.page);
			const denial = `You do not have the right to see ${noun.other}.`;
			if (!within && (refusal === 'Denied' || !kit.mayOpen(person, 'list')))
				return message(h, Heading, kit.title, denial);

			const seen = kit.seenBy(person);
			const { viewed, props: drawn } = viewing(h.props, model.onView);
			const shown = shownIn(drawn);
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
			const countIn = (result: typeof h.queries.total) =>
				Option.map(AsyncResult.value(result), ({ count }) => count);
			const total = countIn(h.queries.total);
			const offersMany = kit.manyUnder(person, listing.filters);
			const isServed = Option.getOrUndefined(AsyncResult.value(h.queries.served))?.runs !== false;
			const selection = kept.under === underOf(h.props) ? kept : cleared(kept);
			const known = Option.getOrUndefined(total);
			const rows = known?.toLocaleString('en') ?? '';
			const closed = exportClosed(h.props.exporting, known);
			const inSight = seenIn(h.props, queries);
			const isTicked = isTickedIn(selection);
			const state = boxFor(selection, inSight);
			const selecting = offersMany.length > 0 &&
				isServed && {
					state,
					text: SelectedFoot(h, {
						key: 'selected',
						props: { selection, seen: inSight },
						fallback: ({ _tag }) =>
							h.span.children(
								_tag === 'Failure' && 'The actions did not arrive. Reload the page to try again.'
							)
					}),
					isTicked: (row: TableRow) => {
						const id = kit.recordIn(row);
						return id === undefined ? undefined : isTicked(id);
					},
					nameOf: (row: TableRow) => kit.titleOf(row, person),
					onRow: (row: TableRow, range: boolean) => ListMessage.PickedRow({ row: row.id, range }),
					onAll: ListMessage.PickedAll()
				};
			const listed = listedIn(drawn, queries);
			const editors = editorsFor(person)?.view(h, edits, listed, h.reads.cells, edited);
			const page = pageAfter(queries.page, saved);
			const order = orderFor(h.props);
			const isMovable = order !== undefined && isInOwnOrder(h.props);
			const first = (positionIn(h.props).page - 1) * listing.take + 1;
			const lateRows = lateOrder();
			const placed = (rows: readonly TableRow[]) =>
				lateRows && isMovable ? lateRows.inOrder(rows, moves) : rows;
			const places = Option.getOrUndefined(AsyncResult.value(h.queries.page))?.places;
			const offered =
				(places ?? longUnder(h.props) !== '') && ((known ?? 0) > ALL_ROWS ? 'over' : 'offered');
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
					state !== 'none' &&
					h.div
						.key('many')
						.class('contents')
						.children(
							SelectedMenu(h, {
								key: 'many',
								props: {
									selection,
									seen: inSight,
									asked: runOf(h.props),
									person,
									within: !!within
								},
								onEmit: {
									Picked: ({ action, many }) => ListMessage.PickedForMany({ action, many })
								},
								fallback: () => h.el('template')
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
							'aria-label': `Export ${rows} ${known === 1 ? noun.one : noun.other}`
						})
						.children(
							Icon(h, DownloadIcon),
							h.span.class('max-md:sr-only').children('Export'),
							h.span.class('tabular-nums').children(rows)
						),
				!within &&
					kit.mayImport(person) &&
					h.a
						.key('import')
						.class(buttonClass({ variant: 'outline', size: 'default' }))
						.attrs({
							href: `${kit.listHref}/import`,
							'aria-label': importTitle(kit),
							title: `Add or change ${kit.noun.other} from a file`
						})
						.children(Icon(h, UploadIcon), h.span.class('max-md:sr-only').children('Import')),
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
										kept: columnsIn(drawn.kept, name),
										shown,
										inView: viewed?.columns !== undefined
									},
									onEmit: {
										Chose: ({ choice }) => ListMessage.ChoseColumns({ choice }),
										Closed: () => ListMessage.OpenedColumns({ open: false })
									},
									fallback: ({ _tag }) => popupFallback(h, 'The columns', _tag === 'Failure')
								})
						]),
				mayCreate(h.props) &&
					(!available || create) &&
					Button(h, {
						variant: within ? 'outline' : 'default',
						size: within ? 'sm' : 'default',
						class: create ? '' : 'invisible',
						...(create?.reason !== undefined && { props: BLOCKED }),
						onPress: ListMessage.ClickedNew()
					})
						.attrs({
							title: create?.reason,
							'aria-keyshortcuts': h.props.letters ? NEW_KEY : undefined
						})
						.children(
							Icon(h, PlusIcon),
							resource.between
								? `Add ${(peer?.isShared ? kit.noun : noun).other}`
								: `New ${noun.one}`
						)
			];
			const isBeside = h.props.kept[numbersKey] !== 0;
			const isOpen = wide === false ? numbers === true : isBeside;
			const cards = (drawer: boolean | null) =>
				Numbers(h, {
					key: 'numbers',
					props: { person, route: h.props.route, drawer, asks: true },
					onEmit: {
						Closed: () => ListMessage.ToggledNumbers({ open: false }),
						Left: () => ListMessage.ToggledNumbers({ open: null })
					},
					fallback: ({ _tag }) => popupFallback(h, 'The numbers', _tag === 'Failure')
				});
			const intro = listIntro(h, Heading, kit, {
				person,
				waiting,
				beside: viewed?.name(h)
			});
			const isAtWork = state !== 'none' || typing !== null || edits?.open != null;
			const drawsFilters = filters.length > 0 || Object.keys(chosen).length > 0 || side === null;
			return h.div
				.attr(AT_WORK, isAtWork ? '' : undefined)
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
						: hasNumbers(h.props)
							? h.div.class('flex items-center justify-between gap-3').children(
									intro,
									Button(h, {
										variant: 'outline',
										size: 'default',
										class: 'aria-expanded:bg-muted max-md:-my-1 max-md:h-10',
										onPress: ListMessage.ToggledNumbers({ open: !isOpen })
									})
										.attr('aria-expanded', `${isOpen}`)
										.children(Icon(h, ChartColumnIcon), 'Numbers'),
									wide === false && numbers !== null && cards(numbers)
								)
							: intro,
					sides && (within ? h.div.class('col-span-full').children(sides) : sides),
					PagedTable(h, {
						within: within !== undefined,
						beside: hasNumbers(h.props) && {
							content: isBeside && h.div.children(wide && cards(null))
						},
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
									entries: placed(editors?.rows ?? page.entries)
								})),
						editors,
						pencils: side !== 'archived' && {
							areShown: phone,
							of: pencilsIn(h, kit, person, editors?.starts)
						},
						position: positionIn(h.props),
						pageSize: listing.take,
						pageSizes: within ? PageSize.literals : PAGE_SIZES,
						search: seen.search.length === 0 ? undefined : (typing ?? address.search),
						sort: `${sort.by}.${sort.descending ? 'desc' : 'asc'}`,
						defaultSort: startIn(h.props),
						total,
						expectedTotal: countIn(h.queries.expectedTotal),
						lastCursor: AsyncResult.value(h.queries.lastPage),
						note: viewed?.notice(h),
						filters:
							(drawsFilters || viewed) &&
							h.div
								.class(
									needsButton(entriesOf(kit, filters))
										? 'contents md:order-last md:flex md:w-full md:items-center md:gap-2'
										: 'contents'
								)
								.children(
									drawsFilters &&
										filterBar(h, {
											kit,
											list: listOf(h.props),
											person,
											fields: filters,
											chosen,
											names,
											state: model.filter,
											shortcut: h.props.letters,
											total: known,
											marks: viewed?.marks(names),
											others: [
												side === null &&
													Button(h, {
														variant: 'outline',
														size: 'default',
														class: 'font-normal max-md:h-10',
														onPress: ListMessage.PickedLimit({ field: ARCHIVED, values: [] })
													})
														.key('sides')
														.attr('aria-label', 'Remove the filter Active and archived')
														.children(
															'Active and archived',
															Icon(h, XIcon, 'text-muted-foreground')
														),
												...(viewed?.besideChips(h, ListMessage.ResetView()) ?? [])
											],
											Popup: FilterPopup,
											onState: (state) => ListMessage.MovedFilter({ state }),
											onChange: (field, values) => ListMessage.ChangedFilter({ field, values }),
											onRemove: (fields, to) => ListMessage.ClearedFilters({ fields, to })
										}),
									viewed &&
										lateViews()?.ViewBar(h, {
											key: 'views',
											props: viewed.bar(names),
											onEmit: { Arranged: (arranged) => ListMessage.ArrangedView(arranged) }
										})
								),
						searches,
						empty: emptyLens(h, kit, unfound) ?? `No ${unfound}.`,
						narrowed: search !== '' || Object.keys(chosen).length > 0,
						notice: refusedMove || noticeOn('The list', h.queries.page, saved),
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
							if (peer)
								return kit.hrefOf(
									kit.field(peer.end).relation,
									valuesOf(row.record)[peer.end],
									person
								);
							const id = kit.recordIn(row);
							return id === undefined ? undefined : kit.recordHref(id);
						},
						toolbar: within ? [] : buttons,
						selecting: selecting || undefined,
						actions:
							(offersMenu(person, within?.through) || isMovable) &&
							((row, index) => {
								const narrowings = narrowingsOn(row, h.props);
								return RowMenu(h, {
									key: `actions-${row.id}`,
									row,
									person,
									saved,
									others: [
										...(isMovable && (known ?? 0) > 1
											? [{ value: MOVE_TO, label: order.title, danger: false }]
											: []),
										...narrowings.map(({ label }, index) => ({
											value: `${ONLY}${index}`,
											label,
											danger: false
										}))
									],
									onPicked: (value) => {
										if (value === MOVE_TO)
											return ListMessage.AskedMoveTo({ row, number: first + index });
										const picked = narrowings.find((_, index) => value === `${ONLY}${index}`);
										return ListMessage.PickedLimit({
											field: picked?.field ?? '',
											values: picked?.values ?? []
										});
									},
									onAction: (action, row) => ListMessage.PickedAction({ action, row, index })
								});
							}),
						order:
							order && !long
								? {
										sort: LIST_PLACE,
										draw:
											isMovable && lateRows
												? (drawing) =>
														lateRows.orderedRows(
															h,
															{
																rows: placed(
																	editors?.rows ??
																		Option.getOrUndefined(AsyncResult.value(page))?.entries ??
																		[]
																),
																first,
																total: known ?? 0,
																nameOf: (row) => kit.titleOf(row, person),
																onMoved: (move) =>
																	ListMessage.Moved({ ...move, savedAt: null, says: '' })
															},
															drawing
														)
												: undefined
									}
								: undefined,
						long: {
							offered: !within && offered,
							size: offered === 'offered' ? address.page_size : listing.take,
							draw:
								long &&
								((rows, drawing) =>
									lateLong()?.longListFor(kit)(
										h,
										{
											long,
											total: known ?? 0,
											edits,
											editors,
											from: [
												drawn,
												kept,
												selecting !== false,
												h.reads.cells,
												...trendsIn(drawn).flatMap((trend) =>
													trendResults(trend, h.queries as object as Results)
												)
											],
											onView: (view) => ListMessage.MovedLong({ view })
										},
										rows,
										drawing
									))
						},
						onAgain: (resource) => ListMessage.AskedAgain({ resource }),
						onSearch: (text) => ListMessage.Typed({ text }),
						onSort: (sort) => ListMessage.PickedSort({ sort }),
						onPageSize: (size) => ListMessage.PickedPageSize({ size }),
						onMove: (position) => ListMessage.MovedPage(position)
					}),
					moveTo &&
						MoveToDialog(h, {
							key: 'move to',
							props: { ...moveTo, total: known ?? 0, listing },
							onEmit: {
								Chosen: ({ number, after, before }) =>
									ListMessage.Moved({
										id: moveTo.id,
										name: moveTo.name,
										after,
										before,
										savedAt: null,
										says: `${moveTo.name} is now number ${number.toLocaleString('en')}`
									}),
								Closed: () => ListMessage.ClosedMoveTo(),
								Settled: () => ListMessage.SettledMoveTo()
							},
							fallback: ({ _tag }) => popupFallback(h, 'The form', _tag === 'Failure')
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
