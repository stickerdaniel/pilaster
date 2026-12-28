import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Head, type Query, Router, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Anchor,
	anchorLabel,
	Button,
	buttonClass,
	ClippedText,
	DropdownMenu,
	Icon,
	PlusIcon,
	XIcon
} from '#repo/components/internal';
import {
	filterableIn,
	idsIn,
	listingOf,
	PAGE_SIZES,
	PageSize,
	type Address,
	type AnyResource,
	type AvailableAlone,
	type Filtered
} from '#repo/core/internal';
import { entriesIn } from '#repo/fields/internal';
import { changesAfter } from '../action/changes.ts';
import { FocusIfLost } from '../focus.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import {
	FIRST_PAGE,
	pageBefore,
	PagedTable,
	Position,
	RowLink,
	widthOf,
	type Column,
	type Page,
	type Sort
} from '../table/paged-table.ts';
import { AnyRow, labelsOf, PageEvents, valuesOf, type Kit } from './kit.ts';
import { BLOCKED, HEADING, itemOf, linkItemOf, message, noticeOn } from './parts.ts';
import { partAs, partOf, prefixOf, RouteValue, type AnyRoutes } from './routes.ts';
import { applySaved, SavedChange } from './saved.ts';

const Alone = Schema.Json as unknown as Schema.Codec<AvailableAlone<AnyResource>, unknown>;

export const ListProps = Schema.Struct({
	route: RouteValue,
	saved: Schema.Array(SavedChange),
	landings: Schema.Int,
	person: Schema.String,
	available: Schema.NullOr(Alone)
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
	Typed: { text: Schema.String },
	PausedTyping: { text: Schema.String },
	PickedFilter: Limit.fields,
	PickedLimit: Limit.fields,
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

const WIDE = 'max-w-full min-w-48';
const ONLY = 'only ';

const chosenIn = ({ filters }: Filtered<AnyResource>) =>
	Object.entries(filters).flatMap(([field, values]) => (values ? [[field, values] as const] : []));

const isAsked = ({ field, values }: typeof Limit.Type, address: object) =>
	JSON.stringify(valuesOf(address)[field] ?? []) === JSON.stringify(values);

const headerWidth = (title: string, sorts: boolean) => title.length * 8 + (sorts ? 48 : 16);

interface TableRow extends AnyRow {
	readonly id: string;
}

export const listPageOf = (kit: Kit, routes: AnyRoutes) => {
	const { resource, queries, noun } = kit;
	const { resourceName } = resource;
	const Heading = Html.ref(`${resourceName}Heading`, 'h1');

	type PageResult = Query.Result<typeof queries.ReadPage>;

	const prefixIn = ({ within }: RowsProps) => (within ? prefixOf(within.list) : '');

	const addressOf = (props: RowsProps) =>
		partOf(props.route.search, prefixIn(props)) as unknown as Address<AnyResource>;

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
		const { search, filters } = listingIn(props);
		return { filtered: { search, filters } };
	};

	const referencesIn = (props: RowsProps) => {
		const { filters } = kit.seenBy(props.person);
		return chosenIn(listingOf(resource, addressOf(props))).filter(
			([field]) => !filters.includes(field) && field !== props.within?.through
		);
	};

	const namedIn = (props: RowsProps) =>
		referencesIn(props).flatMap(([field, values]) =>
			values.flatMap((value) => (value === null ? [] : [{ field, value }]))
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
				const now = applySaved(resource, row, changes);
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
		return entries?.some(({ id }) => id === acted.id)
			? undefined
			: (entries?.[acted.row] ?? entries?.at(-1));
	};

	const columnsFor = (person: string, through = ''): ReadonlyArray<Column<TableRow, string>> => {
		const { list, sorts } = kit.seenBy(person);
		const shown = list.filter((id) => id !== through);
		return shown.map((id, index) => {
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
	};

	const narrowableFor = (person: string, through = '') =>
		kit.referencesFor(person).filter((field) => field !== through);

	const offersMenu = (person: string, through?: string) =>
		kit.mayAct(person) || narrowableFor(person, through).length > 0;

	const narrowingsOn = ({ record, labels, withheld }: TableRow, props: RowsProps) => {
		const { person, within } = props;
		const held = valuesOf(record);
		const chosen = new Map(referencesIn(props));
		const found = narrowableFor(person, within?.through).flatMap((field) => {
			const label = labelsOf({ labels })[field];
			if (!label || kit.isHidden(field, person, held, withheld)) return [];
			const values = chosen.get(field);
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
		props: RowsProps,
		model: Schema.Struct({
			typing: Schema.NullOr(Schema.String),
			acted: Schema.NullOr(Acted),
			limit: Schema.NullOr(Limit)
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
			lastPage: {
				query: queries.FindLastPage,
				args: ({ props }) =>
					kit.mayOpen(props.person, 'list') ? { listing: listingIn(props) } : undefined,
				dropPrevious: true
			}
		}
	}).make({
		init: () => ({ typing: null, acted: null, limit: null }),
		onPropsChange: ({ landings }, previous) =>
			landings === previous.landings ? undefined : ListMessage.Landed(),
		update: ($, message) => {
			const { route, within } = $.props;
			const patch = (search: object, history: 'push' | 'replace' = 'push') =>
				Router.patchSearch(
					routes,
					route,
					partAs(prefixIn($.props), { page: undefined, cursor: undefined, ...search }),
					{ history }
				).pipe(Command.asNoop);
			const filterBy = ({ field, values }: typeof Limit.Type) =>
				patch({ [field]: values.length > 0 ? values : undefined });
			return ListMessage.match(message, {
				Typed: ({ text }) => $.evolve({ typing: () => text }),
				PausedTyping: ({ text }) =>
					$.evolve({ typing: () => null }).run(
						patch({ search: text }, addressOf($.props).search === '' ? 'push' : 'replace')
					),
				PickedFilter: (filter) => $.run(filterBy(filter)),
				PickedLimit: (limit) => $.evolve({ limit: () => limit }).run(filterBy(limit)),
				ClearedFilters: () =>
					$.run(
						patch(Object.fromEntries(filterableIn(resource).map((field) => [field, undefined])))
					),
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
					const heading = within ? ListHeading.at(within.list) : Heading;
					return $.evolve({
						limit: () => null,
						acted: (acted) => (next ? null : acted && { ...acted, landed: true })
					}).run(
						FocusIfLost.make({
							ref: next ? RowLink.at(kit.recordHref(next.id)) : heading
						}).pipe(Command.asNoop)
					);
				}
			});
		},
		subscriptions: ({ model: { typing, acted, limit }, props, queries }) => {
			const { saved } = props;
			const position = positionIn(props);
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
					Subscription.make('lost', acted.id, () => Stream.succeed(ListMessage.Landed())),
				limit &&
					page &&
					isAsked(limit, addressOf(props)) &&
					Subscription.make('limited', limit.field, () => Stream.succeed(ListMessage.Landed()))
			];
		},
		head: ({ props: { within } }) => (within ? [] : [Head.title(kit.title)]),
		view: (h, { typing }) => {
			const { person, saved, available, within } = h.props;
			const address = addressOf(h.props);
			const refusal = refusalIn(h.queries.page);
			const denial = `You do not have the right to see ${noun.other}.`;
			if (!within && (refusal === 'Denied' || !kit.mayOpen(person, 'list')))
				return message(h, Heading, kit.title, denial);

			const seen = kit.seenBy(person);
			const listing = listingOf(seen, address);
			const { search, sort } = listing;
			const isOpen = (field: string) => field !== within?.through;
			const filterable = seen.filters.filter(isOpen);
			const chosen = new Map(chosenIn(listing).filter(([field]) => isOpen(field)));
			const create = available && kit.createOffer(available);
			const alone = available ? kit.aloneOffers(available) : [];
			const named = namedIn(h.props);
			const nameOf = (field: string, value: unknown) => {
				if (value === null) return 'none';
				const at = named.findIndex((each) => each.field === field && each.value === value);
				const result = h.queries.named[at]?.result;
				const page = result && Option.getOrUndefined(AsyncResult.value(result));
				const [row] = page?.entries ?? [];
				const label = row && labelsOf(row)[field];
				return page ? kit.field(field).text({ value: value as never, label }) : '';
			};
			const references = referencesIn(h.props).map(([field, values]) => ({
				field,
				several: values.length > 1,
				name: `${kit.field(field).title}: ${values.map((value) => nameOf(field, value)).join(', ')}`
			}));
			const failed = AsyncResult.fail<unknown, Page<TableRow>>(refusal);
			const mayCreate =
				kit.mayCreate(person) &&
				(!within || (kit.create !== undefined && within.through in kit.inputs(kit.create)));
			const countIn = (result: typeof h.queries.total) =>
				Option.map(AsyncResult.value(result), ({ count }) => count);
			const total = countIn(h.queries.total);
			const buttons = [
				...(within
					? []
					: kit.links.map((link) =>
							Anchor(h, link)
								.key(`link ${link.title}`)
								.class(buttonClass({ variant: 'outline', size: 'default' }))
								.children(anchorLabel(h, link.title, link))
						)),
				(available ? alone.length > 0 : kit.mayActAlone(person)) &&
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
								onEmit: { Picked: ({ value }) => ListMessage.PickedAlone({ action: value }) }
							})
						),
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
					within ? 'contents' : 'flex flex-col gap-6 px-4 py-4 md:py-6 lg:px-6 xl:px-8 2xl:px-16'
				)
				.children(
					within
						? h.div.class('flex min-h-8 items-center gap-2').children(
								h.span.class('mr-auto text-sm text-muted-foreground tabular-nums').children(
									Option.match(total, {
										onNone: () => '',
										onSome: (count) => count.toLocaleString('en')
									})
								),
								buttons
							)
						: h.h1.ref(Heading).class(HEADING).attr('tabindex', '-1').children(kit.title),
					PagedTable(h, {
						within: within !== undefined,
						noun,
						columns: columnsFor(person, within?.through),
						page: refusal ? failed : pageAfter(h.queries.page, saved),
						position: positionIn(h.props),
						pageSize: address.page_size,
						pageSizes: within ? PageSize.literals : PAGE_SIZES,
						search: seen.search.length === 0 ? undefined : (typing ?? address.search),
						sort: `${sort.by}.${sort.descending ? 'desc' : 'asc'}`,
						defaultSort: `${seen.sorts[0] ?? 'id'}.asc` as Sort<string>,
						total,
						expectedTotal: countIn(h.queries.expectedTotal),
						lastCursor: AsyncResult.value(h.queries.lastPage),
						filters:
							(filterable.length > 0 || references.length > 0) &&
							h.div.class('flex flex-wrap items-center gap-2').children(
								filterable.map((field) =>
									h.div
										.key(field)
										.class((chosen.get(field)?.length ?? 0) > 1 ? WIDE : 'w-32.5')
										.children(
											kit.filter(field).filter(h, {
												values: (chosen.get(field) ?? []) as never,
												onPick: (values) => ListMessage.PickedFilter({ field, values })
											})
										)
								),
								references.map(({ field, several, name }) =>
									Button(h, {
										variant: 'outline',
										size: 'default',
										class: `${several ? WIDE : 'w-48'} justify-between font-normal`,
										onPress: ListMessage.PickedLimit({ field, values: [] })
									})
										.key(`only ${field}`)
										.attrs({ title: name, 'aria-label': `Remove the filter ${name}` })
										.children(
											h.span.class('min-w-0 truncate').children(name),
											Icon(h, XIcon, 'text-muted-foreground')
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
						narrowed: search !== '' || chosen.size > 0,
						notice: noticeOn('The list', h.queries.page, saved),
						failure:
							refusal &&
							(refusal === 'Denied' ? denial : `The server refuses this list of ${noun.other}.`),
						href: ({ id }) => kit.recordHref(id),
						toolbar: within ? [] : buttons,
						actions:
							offersMenu(person, within?.through) &&
							((row, index) => {
								const narrowings = narrowingsOn(row, h.props);
								const offers = [
									...kit.mainOffers(row.available).map(itemOf),
									...kit.otherOffers(row.available).map(itemOf),
									...kit.linksOn(row, person).map(linkItemOf)
								];
								const items = [
									...offers,
									...narrowings.map(({ label }, index) => ({
										value: `${ONLY}${index}`,
										label,
										danger: false,
										apart: index === 0 && offers.length > 0
									}))
								];
								const { id, record, withheld, locked, labels, available } = row;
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
											Picked: ({ value }) => {
												const narrowing = narrowings.find(
													(_, index) => value === `${ONLY}${index}`
												);
												return narrowing
													? ListMessage.PickedLimit({
															field: narrowing.field,
															values: narrowing.values
														})
													: ListMessage.PickedAction({
															action: value,
															row: { record, withheld, locked, labels, available },
															index
														});
											}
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

	return {
		ListPage,
		ListAhead,
		RecordList: ListPage,
		widthFor: (person: string, through: string) =>
			widthOf(columnsFor(person, through), offersMenu(person, through))
	};
};
