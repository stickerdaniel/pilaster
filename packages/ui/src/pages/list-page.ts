import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Head, type Query, Router, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, ClippedText, DropdownMenu, Icon, PlusIcon, XIcon } from '#repo/components';
import {
	listingOf,
	PageSize,
	type Address,
	type AnyResource,
	type AvailableAlone
} from '#repo/core';
import { changesAfter, isBehind } from '../action/changes.ts';
import { FocusIfLost } from '../focus.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import {
	FIRST_PAGE,
	pageBefore,
	PagedTable,
	Position,
	RowLink,
	type Column,
	type Page,
	type Sort
} from '../table/paged-table.ts';
import { AnyRow, labelsOf, PageEvents, valuesOf, type Kit } from './kit.ts';
import { BLOCKED, HEADING, itemOf, message } from './parts.ts';
import { RouteValue, type AnyRoutes } from './routes.ts';
import { applySaved, SavedChange } from './saved.ts';

const Alone = Schema.Json as unknown as Schema.Codec<AvailableAlone<AnyResource>, unknown>;

export const ListProps = Schema.Struct({
	route: RouteValue,
	saved: Schema.Array(SavedChange),
	landings: Schema.Int,
	person: Schema.String,
	available: Schema.NullOr(Alone)
});

type ListProps = typeof ListProps.Type;

const ListMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	PausedTyping: { text: Schema.String },
	PickedFilter: { field: Schema.String, value: Schema.Unknown },
	ClearedFilters: {},
	PickedSort: { sort: Schema.String },
	PickedPageSize: { size: Schema.Number },
	MovedPage: { page: Schema.Int, cursor: Schema.NullOr(Schema.String) },
	RefusedCursor: {},
	EmptiedPage: { position: Position },
	PickedAction: { action: Schema.String, row: AnyRow, index: Schema.Int },
	PickedAlone: { action: Schema.String },
	ClickedNew: {},
	Landed: {}
});

const Acted = Schema.Struct({ id: Schema.String, row: Schema.Int, landed: Schema.Boolean });

const headerWidth = (title: string, sorts: boolean) => title.length * 8 + (sorts ? 48 : 16);

interface TableRow extends AnyRow {
	readonly id: string;
}

export const listPageOf = (kit: Kit, routes: AnyRoutes) => {
	const { resource, queries, noun } = kit;
	const { resourceName } = resource;
	const Heading = Html.ref(`${resourceName}Heading`, 'h1');

	type PageResult = Query.Result<typeof queries.ReadPage>;

	const addressOf = ({ search }: RouteValue) => search as unknown as Address<AnyResource>;

	const positionIn = (route: RouteValue): Position => {
		const { page, cursor } = addressOf(route);
		return page > 1 && cursor !== undefined ? { page, cursor } : FIRST_PAGE;
	};

	const listingIn = (route: RouteValue, person: string) =>
		listingOf(kit.seenBy(person), addressOf(route));

	const filteredIn = (route: RouteValue, person: string) => {
		if (!kit.mayOpen(person, 'list')) return undefined;
		const { search, filters } = listingIn(route, person);
		return { filtered: { search, filters } };
	};

	const pageAfter = (
		result: PageResult,
		saved: readonly SavedChange[]
	): AsyncResult.AsyncResult<Page<TableRow>, unknown> => {
		const changes = changesAfter(saved, result);
		return AsyncResult.map(result, (page) => ({
			...page,
			entries: page.entries.flatMap((row) => {
				const now = applySaved(resource, row, changes);
				return now ? [{ ...now, id: now.record.id }] : [];
			})
		}));
	};

	const noticeOn = (result: PageResult, saved: readonly SavedChange[]) => {
		if (isBehind(saved, result)) return 'Saved. The list is not up to date yet.';
		const isOld = AsyncResult.isFailure(result) && Option.isSome(AsyncResult.value(result));
		return isOld && !refusalIn(result) ? 'The list may not be up to date. Trying again.' : '';
	};

	const rowAfter = (
		acted: typeof Acted.Type | null,
		result: PageResult,
		saved: readonly SavedChange[]
	) => {
		if (!acted || !saved.some(({ id }) => id === acted.id)) return undefined;
		const entries = Option.getOrUndefined(AsyncResult.value(pageAfter(result, saved)))?.entries;
		return entries?.some(({ id }) => id === acted.id)
			? undefined
			: (entries?.[acted.row] ?? entries?.at(-1));
	};

	const columnsFor = (person: string): ReadonlyArray<Column<TableRow, string>> => {
		const { list, sorts } = kit.seenBy(person);
		return list.map((id, index) => {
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
					if (kit.accessOf(id, person, values, withheld) === 'hidden')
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
	};

	const pageAt = ({ route, person }: ListProps) =>
		kit.mayOpen(person, 'list')
			? { listing: listingIn(route, person), cursor: positionIn(route).cursor }
			: undefined;

	const neighboursOf = ({ route, person }: ListProps, shown: PageResult) =>
		Option.match(AsyncResult.value(shown), {
			onNone: () => [],
			onSome: (page) => {
				const position = positionIn(route);
				const listing = listingIn(route, person);
				return [
					...(position.page > 1 ? [pageBefore(position, page).cursor] : []),
					...(page.next ? [page.next] : [])
				].map((cursor) => ({ listing, cursor }));
			}
		});

	const ListAhead = Html.component({
		name: `${resourceName}List`,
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

	const ListPage = Html.component({
		name: `${resourceName}List`,
		props: ListProps,
		model: Schema.Struct({
			typing: Schema.NullOr(Schema.String),
			acted: Schema.NullOr(Acted)
		}),
		message: ListMessage,
		events: PageEvents,
		queries: {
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
			total: {
				query: queries.CountRecords,
				args: ({ props: { route, person } }) => filteredIn(route, person)
			},
			expectedTotal: {
				query: queries.CountRecords,
				args: ({ props: { route, person } }) => filteredIn(route, person),
				dropPrevious: true
			},
			lastPage: {
				query: queries.FindLastPage,
				args: ({ props: { route, person } }) =>
					kit.mayOpen(person, 'list') ? { listing: listingIn(route, person) } : undefined,
				dropPrevious: true
			}
		}
	}).make({
		init: () => ({ typing: null, acted: null }),
		onPropsChange: ({ landings }, previous) =>
			landings === previous.landings ? undefined : ListMessage.Landed(),
		update: ($, message) => {
			const { route } = $.props;
			const patch = (search: object, history: 'push' | 'replace' = 'push') =>
				Router.patchSearch(
					routes,
					route,
					{ page: undefined, cursor: undefined, ...search },
					{ history }
				).pipe(Command.asNoop);
			return ListMessage.match(message, {
				Typed: ({ text }) => $.evolve({ typing: () => text }),
				PausedTyping: ({ text }) =>
					$.evolve({ typing: () => null }).run(
						patch({ search: text }, addressOf(route).search === '' ? 'push' : 'replace')
					),
				PickedFilter: ({ field, value }) => $.run(patch({ [field]: value })),
				ClearedFilters: () =>
					$.run(patch(Object.fromEntries(resource.filters.map((field) => [field, undefined])))),
				PickedSort: ({ sort }) => $.run(patch({ sort })),
				PickedPageSize: ({ size }) =>
					$.run(patch({ page_size: PageSize.literals.find((known) => known === size) })),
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
				ClickedNew: () => $.emit(PageEvents.OpenedForm({ id: null })),
				Landed: () => {
					const next = rowAfter($.model.acted, $.queries.page, $.props.saved);
					return $.evolve({
						acted: (acted) => (next ? null : acted && { ...acted, landed: true })
					}).run(
						FocusIfLost.make({ ref: next ? RowLink.at(next.id) : Heading }).pipe(Command.asNoop)
					);
				}
			});
		},
		subscriptions: ({ model: { typing, acted }, props: { route, saved }, queries }) => {
			const position = positionIn(route);
			const page = Option.getOrUndefined(AsyncResult.value(pageAfter(queries.page, saved)));
			return [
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
					Subscription.make('lost', acted.id, () => Stream.succeed(ListMessage.Landed()))
			];
		},
		head: () => [Head.title(kit.title)],
		view: (h, { typing }) => {
			const { route, person, saved, available } = h.props;
			const address = addressOf(route);
			const refusal = refusalIn(h.queries.page);
			if (refusal === 'Denied' || !kit.mayOpen(person, 'list'))
				return message(h, Heading, kit.title, `You do not have the right to see ${noun.other}.`);

			const seen = kit.seenBy(person);
			const { filters, sort } = listingOf(seen, address);
			const chosen = new Map<string, unknown>(Object.entries(filters));
			const create = available && kit.createOffer(available);
			const alone = available ? kit.aloneOffers(available) : [];
			const failed = AsyncResult.fail<unknown, Page<TableRow>>(refusal);
			return h.div
				.class('flex flex-col gap-6 px-4 py-4 md:py-6 lg:px-6 xl:px-8 2xl:px-16')
				.children(
					h.h1.ref(Heading).class(HEADING).attr('tabindex', '-1').children(kit.title),
					PagedTable(h, {
						noun,
						columns: columnsFor(person),
						page: refusal ? failed : pageAfter(h.queries.page, saved),
						position: positionIn(route),
						pageSize: address.page_size,
						pageSizes: PageSize.literals,
						search: seen.search.length === 0 ? undefined : (typing ?? address.search),
						sort: `${sort.by}.${sort.descending ? 'desc' : 'asc'}`,
						defaultSort: `${seen.sorts[0] ?? 'id'}.asc` as Sort<string>,
						total: AsyncResult.value(h.queries.total),
						expectedTotal: AsyncResult.value(h.queries.expectedTotal),
						lastCursor: AsyncResult.value(h.queries.lastPage),
						filters:
							seen.filters.length > 0 &&
							h.div.class('flex flex-wrap items-center gap-2').children(
								seen.filters.map((field) =>
									h.div
										.key(field)
										.class('w-32.5')
										.children(
											kit.field(field).filter(h, {
												value: chosen.get(field) as never,
												onPick: (value) => ListMessage.PickedFilter({ field, value })
											})
										)
								),
								chosen.size > 0 &&
									Button(h, {
										variant: 'ghost',
										size: 'sm',
										class: 'px-2',
										onPress: ListMessage.ClearedFilters()
									}).children(Icon(h, XIcon), 'Clear')
							),
						notice: noticeOn(h.queries.page, saved),
						failure: refusal && `The server refuses this list of ${noun.other}.`,
						href: ({ id }) => kit.recordHref(id),
						toolbar: [
							alone.length > 0 &&
								DropdownMenu(h, {
									key: 'alone',
									props: {
										label: 'Actions',
										variant: 'outline',
										size: 'icon',
										items: alone.map(itemOf)
									},
									onEmit: { Picked: ({ value }) => ListMessage.PickedAlone({ action: value }) }
								}),
							kit.mayCreate(person) &&
								(!available || create) &&
								Button(h, {
									variant: 'default',
									size: 'default',
									class: create ? '' : 'invisible',
									...(create?.reason !== undefined && { props: BLOCKED }),
									onPress: ListMessage.ClickedNew()
								})
									.attr('title', create?.reason)
									.children(Icon(h, PlusIcon), `New ${noun.one}`)
						],
						actions:
							kit.mayAct(person) &&
							((row, index) => {
								const items = [
									...kit.mainOffers(row.available),
									...kit.otherOffers(row.available)
								].map(itemOf);
								const { id, record, withheld, labels, available } = row;
								return (
									items.length > 0 &&
									DropdownMenu(h, {
										key: `actions-${id}`,
										props: {
											label: `Actions for ${kit.titleOf(row, person)}`,
											variant: 'ghost',
											size: 'icon-sm',
											items
										},
										onEmit: {
											Picked: ({ value }) =>
												ListMessage.PickedAction({
													action: value,
													row: { record, withheld, labels, available },
													index
												})
										}
									})
								);
							}),
						onSearch: (text) => ListMessage.Typed({ text }),
						onSort: (sort) => ListMessage.PickedSort({ sort }),
						onPageSize: (size) => ListMessage.PickedPageSize({ size }),
						onMove: (position) => ListMessage.MovedPage(position)
					})
				);
		}
	});

	return { ListPage, ListAhead };
};
