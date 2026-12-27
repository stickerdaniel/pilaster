import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Head, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import {
	LayoutDashboardIcon,
	Table2Icon,
	Toaster,
	ToastProvider,
	type IconData
} from '#repo/components/internal';
import type { AnyAction } from '#repo/core/internal';
import { initialsOf } from '#repo/fields/internal';
import { changesAfter } from '../action/changes.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import { SignedInApp, SignOut } from '../session/gate.ts';
import { Shell } from '../shell.ts';
import { AvailableResult, FoundResult, type currentOf } from './current.ts';
import type { dashboardPageOf } from './dashboard-page.ts';
import { AnyRow, surfaceTitle, type Board, type Entry, type Kit, type PageEvents } from './kit.ts';
import type { listPageOf } from './list-page.ts';
import { navigationOf, opensForm, recordIn, resourceIn } from './navigation.ts';
import type { recordFormOf } from './record-form.ts';
import { KeepFolded, listId, listSection } from './record-lists.ts';
import type { recordPageOf } from './record-page.ts';
import { routeTo, RouteValue, SIGN_OUT, spotOf, type AnyRoutes } from './routes.ts';
import { applySaved, SavedChange } from './saved.ts';

export interface Pages extends ReturnType<typeof listPageOf> {
	readonly kit: Kit;
	readonly Current: ReturnType<typeof currentOf>;
	readonly RecordPage: ReturnType<typeof recordPageOf>;
	readonly Form: ReturnType<typeof recordFormOf>;
}

export interface Desk {
	readonly entry: Entry;
	readonly icon: IconData | undefined;
	readonly pages: () => Pages;
}

export interface Account {
	readonly name: string;
	readonly detail: string;
}

const Asked = Schema.Struct({
	resource: Schema.String,
	action: Schema.String,
	row: Schema.NullOr(AnyRow),
	turn: Schema.Int,
	open: Schema.Boolean
});

const Place = Schema.Struct({ route: RouteValue, index: Schema.Int });

const RecordRead = Schema.Struct({
	resource: Schema.String,
	id: Schema.String,
	result: FoundResult
});

const PAGE_ITSELF = '';

const NOTHING_ASKED = { open: false, turn: 0, action: null, row: null };

const closed = (asked: typeof Asked.Type | null) => asked && { ...asked, open: false };

export const appOf = (
	{ title, account }: { readonly title: string; readonly account: (person: string) => Account },
	routes: AnyRoutes,
	desks: ReadonlyMap<string, Desk>,
	{
		boards,
		page: boardPage
	}: {
		readonly boards: readonly Board[];
		readonly page: () => ReturnType<typeof dashboardPageOf>;
	}
) => {
	const entries = new Map([...desks].map(([name, { entry }]) => [name, entry]));
	const navigation = navigationOf(routes, entries, boards);
	const { samePage, sameRoute } = navigation;
	const titled = (page: string) => `${page} - ${title}`;
	const pagesAt = (route: RouteValue) => desks.get(resourceIn(route) ?? '')?.pages();
	const signOut = routes.print({ _tag: SIGN_OUT, params: {}, search: {} });
	const replaceWith = (route: RouteValue) => Router.replace(routes, route).pipe(Command.asNoop);

	const AppModel = Schema.Struct({
		place: Place,
		page: RouteValue,
		next: Schema.NullOr(Place),
		records: Schema.Array(RecordRead),
		available: Schema.Array(Schema.Struct({ resource: Schema.String, result: AvailableResult })),
		slow: Schema.Boolean,
		lists: Schema.Record(Schema.String, RouteValue),
		listAt: Schema.NullOr(Schema.Int),
		pageIsBefore: Schema.Boolean,
		behind: Schema.NullOr(Schema.String),
		form: Schema.Struct({
			turn: Schema.Int,
			jumps: Schema.Int,
			held: Schema.Boolean,
			closing: Schema.Boolean
		}),
		asked: Schema.NullOr(Asked),
		saved: Schema.Array(SavedChange),
		folded: Schema.Array(Schema.String),
		opener: Schema.String,
		landings: Schema.Record(Schema.String, Schema.Int),
		leaving: Schema.String
	});
	type AppModel = typeof AppModel.Type;

	const AppMessage = UiSchema.TaggedEnum({
		ChangedRoute: { place: Place, popped: Schema.Boolean },
		ReadRecord: { read: RecordRead },
		ReadAvailable: { resource: Schema.String, result: AvailableResult },
		WaitedForNext: {},
		AskedForAction: {
			resource: Schema.String,
			action: Schema.String,
			row: Schema.NullOr(AnyRow),
			opener: Schema.String
		},
		OpenedForm: { route: RouteValue, opener: Schema.String },
		ToggledList: { list: Schema.String },
		AllowedForm: {},
		RefusedForm: {},
		SavedAction: { change: Schema.NullOr(SavedChange), stays: Schema.Boolean },
		SavedForm: { change: Schema.NullOr(SavedChange), stays: Schema.Boolean },
		ClosedAction: {},
		ClosedForm: {},
		ReleasedForm: {},
		Settled: {}
	});

	const isAt = ({ resource, id }: typeof RecordRead.Type, route: RouteValue) => {
		const spot = recordIn(route);
		return resource === spot?.resource && id === spot.id;
	};

	const recordAt = ({ records }: Pick<AppModel, 'records'>, route: RouteValue) =>
		records.find((read) => isAt(read, route)) ?? null;

	const availableOf = ({ available }: Pick<AppModel, 'available'>, resource: string | undefined) =>
		available.find((read) => read.resource === resource) ?? null;

	const listsOn = (page: RouteValue, person: string) => {
		const shown = recordIn(page);
		const lists = shown ? (entries.get(shown.resource)?.lists(person) ?? []) : [];
		return lists.map((list) => ({ ...list, kept: `${shown?.resource}.${list.name}` }));
	};

	const openListsIn = ({ page, folded }: Pick<AppModel, 'page' | 'folded'>, person: string) =>
		listsOn(page, person).filter(({ kept }) => !folded.includes(kept));

	const aloneIn = (model: Pick<AppModel, 'page' | 'folded' | 'place'>, person: string) =>
		new Set([
			resourceIn(model.place.route),
			...openListsIn(model, person).map(({ resource }) => resource.resourceName)
		]);

	const withReads = (model: AppModel, route: RouteValue, person: string): AppModel => {
		const alone = aloneIn(model, person);
		return {
			...model,
			records: model.records.filter((read) => isAt(read, route) || isAt(read, model.page)),
			available: model.available.filter(({ resource }) => alone.has(resource))
		};
	};

	const arrive = (
		model: AppModel,
		place: typeof Place.Type,
		person: string,
		behind?: RouteValue | null
	): AppModel => {
		const trail = navigation.arrive(model, place, person, behind);
		const isForm = opensForm(place.route);
		const isNewForm = isForm && !sameRoute(place.route, model.place.route);
		const stays = samePage(trail.page, model.page);
		const arrived: AppModel = {
			...model,
			...trail,
			next: null,
			slow: false,
			opener: stays ? model.opener : PAGE_ITSELF,
			form: isNewForm
				? {
						turn: model.form.turn + 1,
						jumps: model.form.jumps + (opensForm(model.place.route) ? 1 : 0),
						held: false,
						closing: false
					}
				: { ...model.form, closing: false },
			asked: stays && !isForm ? model.asked : closed(model.asked)
		};
		return withReads(arrived, place.route, person);
	};

	const foundAt = (model: AppModel, route: RouteValue) => {
		const record = recordAt(model, route);
		return record && Option.getOrNull(AsyncResult.value(record.result));
	};

	const currentAt = (model: AppModel, route: RouteValue) => {
		const [read, found] = [recordAt(model, route), foundAt(model, route)];
		const resource = pagesAt(route)?.kit.resource;
		if (!read || !found || !resource) return found;
		const saved = model.saved.filter((change) => change.resource === resource.resourceName);
		return applySaved(resource, found, changesAfter(saved, read.result)) ?? found;
	};

	const listBefore = (resource: string, lists: AppModel['lists']) =>
		lists[resource] ?? navigation.listOf(resource);

	const isGone = (model: AppModel, route: RouteValue) => {
		const record = recordAt(model, route);
		return record !== null && Option.contains(AsyncResult.value(record.result), null);
	};

	const aloneOf = (model: AppModel, resource: string | undefined) => {
		const available = availableOf(model, resource);
		return available && Option.getOrNull(AsyncResult.value(available.result));
	};

	const formAheadOf = (model: AppModel) => {
		const kit = pagesAt(model.page)?.kit;
		const found = foundAt(model, model.page);
		const alone = recordIn(model.page) ? null : aloneOf(model, resourceIn(model.page));
		const offer = found ? kit?.updateOffer(found.available) : alone && kit?.createOffer(alone);
		return kit && offer && offer.reason === undefined ? { kit, action: offer.action } : undefined;
	};

	const verdictOn = (model: AppModel, route: RouteValue): 'allowed' | 'refused' | undefined => {
		const kit = pagesAt(route)?.kit;
		if (!kit || !opensForm(route)) return undefined;
		const isNew = recordIn(route) === undefined;
		const result: AsyncResult.AsyncResult<object | null, { readonly _tag: string }> | undefined = (
			isNew ? availableOf(model, resourceIn(route)) : recordAt(model, route)
		)?.result;
		if (!result || result.waiting) return undefined;
		const parent = recordAt(model, model.page);
		if (isNew && recordIn(model.page) && (!parent || AsyncResult.isInitial(parent.result)))
			return undefined;
		if (refusalIn(result)) return 'refused';
		if (!AsyncResult.isSuccess(result)) return undefined;
		const found = foundAt(model, route);
		const alone = aloneOf(model, resourceIn(route));
		const offer = isNew
			? alone && kit.createOffer(alone)
			: found && !found.removed && kit.updateOffer(found.available);
		return offer && offer.reason === undefined ? 'allowed' : 'refused';
	};

	const showsForm = (model: AppModel) => {
		const { place, next, form } = model;
		return (
			opensForm(place.route) &&
			next === null &&
			!form.closing &&
			(form.held || verdictOn(model, place.route) === 'allowed')
		);
	};

	const formTitle = (model: AppModel, person: string) => {
		const { route } = model.place;
		const kit = pagesAt(route)?.kit;
		if (!kit || !opensForm(route)) return null;
		if (spotOf(route)?.screen === 'new') return `New ${kit.noun.one}`;
		const found = currentAt(model, route);
		return found && kit.update && !found.removed
			? surfaceTitle(kit.update, kit, kit.titleOf(found, person))
			: null;
	};

	const pageTitle = (model: AppModel, person: string) => {
		const { page } = model;
		if (navigation.boardAt(page)) return navigation.dashboardTitle(person);
		const kit = pagesAt(page)?.kit;
		if (!kit) return 'Page not found';
		if (recordIn(page) === undefined) return kit.title;
		const found = currentAt(model, page);
		return found ? kit.titleOf(found, person) : kit.one;
	};

	const prefetched = [...desks.keys()].flatMap((resource) => [
		routeTo(resource, 'list')._tag,
		routeTo(resource, 'record')._tag
	]);
	const boardAhead = (person: string) => (route: RouteValue) => [
		Router.page(boardPage(), { route, person, title: navigation.dashboardTitle(person) })
	];
	const pagesAhead = (person: string) => (route: RouteValue) => {
		const [pages, id] = [pagesAt(route), recordIn(route)?.id];
		const blank = { saved: [], landings: 0, person };
		if (!pages) return [];
		return id === undefined
			? [Router.page(pages.ListAhead, { ...blank, route, available: null })]
			: [Router.page(pages.RecordPage, { ...blank, id, lists: [], covered: false })];
	};

	return Html.component({
		name: 'App',
		props: SignedInApp.props,
		model: AppModel,
		message: AppMessage
	}).make({
		init: ($) => {
			const { person, url, index, folded } = $.props;
			const route = navigation.parse(url);
			const model: AppModel = {
				...navigation.start({ route, index }, person),
				next: null,
				records: [],
				available: [],
				slow: false,
				form: { turn: 1, jumps: 0, held: false, closing: false },
				asked: null,
				saved: [],
				folded,
				opener: PAGE_ITSELF,
				landings: {},
				leaving: ''
			};
			if (route._tag === SIGN_OUT) return $.set(model).run(SignOut.make({ person }));
			const visible = navigation.visible(route, person);
			return sameRoute(visible, route) ? model : $.set(model).run(replaceWith(visible));
		},
		update: {
			ChangedRoute: ($, { place, popped }) => {
				const { model } = $;
				const { person } = $.props;
				const { route } = place;
				if (route._tag === SIGN_OUT) return $.run(SignOut.make({ person }));
				const visible = navigation.visible(route, person);
				if (!sameRoute(visible, route)) return $.set({ ...model, place }).run(replaceWith(visible));
				if (!popped && navigation.waitsFor(route, model.place.route, person))
					return $.set({
						...model,
						next: place,
						slow: false,
						leaving: model.next ? model.leaving : pageTitle(model, person)
					});
				const arrived = arrive(model, place, person);
				return samePage(arrived.page, model.page) ? arrived : $.set(arrived).viewTransition();
			},
			ReadRecord: ($, { read }) => {
				const { result } = read;
				const others = $.model.records.filter(({ resource }) => resource !== read.resource);
				const model = { ...$.model, records: [...others, read] };
				if (!model.next || !isAt(read, model.next.route) || AsyncResult.isInitial(result))
					return model;
				if (opensForm(model.next.route) && result.waiting) return model;
				const found = AsyncResult.isSuccess(result) ? result.value : null;
				const behind = found && !found.removed ? model.page : null;
				const arrived = arrive(model, model.next, $.props.person, behind);
				return model.slow || samePage(arrived.page, model.page)
					? arrived
					: $.set(arrived).viewTransition();
			},
			ReadAvailable: ($, read) => {
				const others = $.model.available.filter(({ resource }) => resource !== read.resource);
				return $.set({ ...$.model, available: [...others, read] });
			},
			WaitedForNext: ($) => $.set({ ...$.model, slow: true }),
			AskedForAction: ($, { resource, action, row, opener }) =>
				$.set({
					...$.model,
					opener,
					asked: { resource, action, row, turn: ($.model.asked?.turn ?? 0) + 1, open: true }
				}),
			OpenedForm: ($, { route, opener }) =>
				$.set({ ...$.model, opener }).run(Router.push(routes, route).pipe(Command.asNoop)),
			ToggledList: ($, { list }) => {
				const { folded, place } = $.model;
				const lists = folded.includes(list)
					? folded.filter((each) => each !== list)
					: [...folded, list];
				return $.set(withReads({ ...$.model, folded: lists }, place.route, $.props.person)).run(
					KeepFolded.make({ lists }).pipe(Command.asNoop)
				);
			},
			AllowedForm: ($) => $.set({ ...$.model, form: { ...$.model.form, held: true } }),
			RefusedForm: ($) => $.run(replaceWith($.model.page)),
			SavedAction: ($, { change, stays }) =>
				$.set({
					...$.model,
					saved: [...$.model.saved, ...(change ? [change] : [])],
					asked: stays ? $.model.asked : closed($.model.asked)
				}),
			SavedForm: ($, { change, stays }) =>
				$.set({
					...$.model,
					saved: [...$.model.saved, ...(change ? [change] : [])],
					form: { ...$.model.form, closing: !stays }
				}),
			ClosedAction: ($) => $.set({ ...$.model, asked: closed($.model.asked) }),
			ClosedForm: ($) => $.set({ ...$.model, form: { ...$.model.form, closing: true } }),
			ReleasedForm: ($) => {
				const { form, pageIsBefore, page, lists } = $.model;
				if (!form.closing) return $.model;
				if (isGone($.model, page))
					return $.run(replaceWith(listBefore(resourceIn(page) ?? '', lists)));
				return pageIsBefore
					? $.run(Router.Back.make({}).pipe(Command.asNoop))
					: $.run(replaceWith(page));
			},
			Settled: ($) => {
				const { place, page, lists, listAt, saved, landings, opener } = $.model;
				const shown = recordIn(page);
				const gone =
					shown &&
					samePage(place.route, page) &&
					(isGone($.model, page) ||
						saved.some(
							({ resource, id, record }) =>
								record === null && resource === shown.resource && id === shown.id
						));
				if (!gone)
					return $.set({
						...$.model,
						landings: { ...landings, [opener]: (landings[opener] ?? 0) + 1 }
					});
				return listAt !== null && place.index === listAt + 1
					? $.run(Router.Back.make({}).pipe(Command.asNoop))
					: $.run(replaceWith(listBefore(shown.resource, lists)));
			}
		},
		subscriptions: ({ model, props: { person } }) => {
			const { place, next, slow, form } = model;
			const verdict = !next && !form.held && !form.closing && verdictOn(model, place.route);
			const found = foundAt(model, place.route);
			const spot = recordIn(place.route);
			const ahead = formAheadOf(model);
			return [
				Router.subscription(routes, (next ?? place).route, (route, { action, index }) =>
					AppMessage.ChangedRoute({ place: { route, index }, popped: action === 'pop' })
				),
				Router.prefetch(
					routes,
					Object.fromEntries([
						...prefetched.map((tag) => [tag, pagesAhead(person)] as const),
						...boards.map(({ tag }) => [tag, boardAhead(person)] as const)
					])
				),
				spot &&
					found &&
					Subscription.make(
						'live',
						`${spot.resource} ${spot.id}`,
						() => pagesAt(place.route)?.kit.follow(spot.id, found) ?? Stream.never
					),
				ahead &&
					Subscription.make('ahead', ahead.kit.resource.resourceName, () =>
						Stream.drain(Stream.fromEffect(Effect.promise(() => ahead.kit.preload(ahead.action))))
					),
				verdict === 'allowed' &&
					Subscription.make('allowed', form.turn, () => Stream.succeed(AppMessage.AllowedForm())),
				verdict === 'refused' &&
					Subscription.make('refused', form.turn, () => Stream.succeed(AppMessage.RefusedForm())),
				next && Router.unsettled,
				next &&
					!slow &&
					Subscription.make('slow', next.index, () =>
						Stream.fromEffect(Effect.as(Effect.sleep('250 millis'), AppMessage.WaitedForNext()))
					)
			];
		},
		head: ({ model, props: { person } }) => {
			const form = formTitle(model, person);
			return [
				Head.titleTemplate(titled),
				HtmlHead.lang('en'),
				...(form === null ? [] : [Head.reduce(() => ({ title: titled(form) }))])
			];
		},
		view: (h, model) => {
			const { person, sidebar } = h.props;
			const { place, page, next, slow, lists, behind, form, asked, landings, leaving } = model;
			const spot = spotOf(page);
			const pages = pagesAt(page);
			const editing = showsForm(model);
			const found = currentAt(model, place.route);
			const docks = spot?.screen === 'record';
			const here = next ? leaving : pageTitle(model, person);
			const lang = docks ? pages?.kit.langOf(here) : undefined;
			const kitOf = (resource = '') => desks.get(resource)?.pages().kit;
			const paged = (kit: Kit | undefined, action: AnyAction | undefined) =>
				action && kit?.shapeOf(action) === 'page' ? action : undefined;
			const formKit = kitOf(resourceIn(place.route));
			const isNew = spotOf(place.route)?.screen === 'new';
			const formAction = isNew ? formKit?.create : formKit?.update;
			const formPage = editing ? paged(formKit, formAction) : undefined;
			const askedKit = asked?.open ? kitOf(asked.resource) : undefined;
			const actionPage = paged(askedKit, askedKit?.actionNamed(asked?.action ?? ''));
			const { name, detail } = account(person);
			const listed = listsOn(page, person);
			const isDocked = (resource: string) => docks && resource === spot.resource;

			const about = (resource: string, opener: string) => ({
				saved: model.saved.filter((change) => change.resource === resource),
				landings: landings[opener] ?? 0,
				person
			});
			const onEmit = (
				resource: string,
				opener = PAGE_ITSELF,
				search: RouteValue['search'] = {}
			) => ({
				Asked: ({ action, row }: Extract<PageEvents, { readonly _tag: 'Asked' }>) =>
					AppMessage.AskedForAction({ resource, action, row, opener }),
				OpenedForm: ({ id }: Extract<PageEvents, { readonly _tag: 'OpenedForm' }>) =>
					AppMessage.OpenedForm({
						route:
							id === null
								? routeTo(resource, 'new', { search })
								: routeTo(resource, 'edit', { id }),
						opener
					})
			});

			const listsIn = (id: string) =>
				listed.flatMap(({ name, resource, through, kept }) => {
					const { resourceName } = resource;
					const other = desks.get(resourceName)?.pages();
					if (!other) return [];
					const { kit, RecordList, widthFor } = other;
					const isAlone = listed.filter((list) => list.resource === resource).length === 1;
					return [
						{
							name,
							title: isAlone
								? kit.title
								: `${kit.title} (${kit.field(through).title.toLowerCase()})`,
							needs: widthFor(person, through),
							onToggle: AppMessage.ToggledList({ list: kept }),
							rows: model.folded.includes(kept)
								? undefined
								: RecordList(h, {
										key: name,
										props: {
											...about(resourceName, name),
											route: page,
											available: aloneOf(model, resourceName),
											within: { list: name, through, id }
										},
										onEmit: onEmit(resourceName, name, { [through]: id })
									})
						}
					];
				});

			const content = () => {
				if (navigation.boardAt(page))
					return boardPage()(h, {
						key: 'dashboard',
						props: { route: page, person, title: navigation.dashboardTitle(person) }
					});
				if (!pages || !spot)
					return h.p
						.class('p-4 text-muted-foreground lg:p-6')
						.children('This page does not exist.');
				const props = about(spot.resource, PAGE_ITSELF);
				const key = routes.printPath(page);
				if (spot.id === undefined)
					return pages.ListPage(h, {
						key,
						props: { ...props, route: page, available: aloneOf(model, spot.resource) },
						onEmit: onEmit(spot.resource)
					});
				const isAsked = asked?.open && isDocked(asked.resource);
				const action = isAsked ? pages.kit.actionNamed(asked.action) : undefined;
				const isEdited = editing && isDocked(resourceIn(place.route) ?? '');
				const lists = listsIn(spot.id);
				return pages.RecordPage(h, {
					key,
					props: {
						...props,
						id: spot.id,
						lists: lists.map(({ name, title }) => ({ id: listId(name), title })),
						covered: isEdited || (action !== undefined && pages.kit.shapeOf(action) !== 'dialog')
					},
					onEmit: onEmit(spot.resource),
					slots: { lists: lists.map((list) => listSection(h, list)) }
				});
			};

			const target = (next ?? place).route;
			const alone = aloneIn(model, person);
			const currentOf = (resource: string, { entry, pages }: Desk) => {
				const shown = [target, page].map(recordIn).find((spot) => spot?.resource === resource);
				const id = shown?.id ?? null;
				return pages().Current(h, {
					key: `current ${resource}`,
					props: {
						id: entry.mayOpen(person, 'record') ? id : null,
						alone: alone.has(resource) && entry.mayOpen(person, 'list')
					},
					onEmit: {
						ReadRecord: ({ result }) =>
							id === null ? undefined : AppMessage.ReadRecord({ read: { resource, id, result } }),
						ReadAvailable: ({ result }) => AppMessage.ReadAvailable({ resource, result })
					}
				});
			};
			const read = new Set([resourceIn(target), resourceIn(page), ...alone]);

			const surfacesOf = ({ kit, Form }: Pages) => {
				const { resourceName } = kit.resource;
				const isHere = resourceIn(place.route) === resourceName;
				const live =
					isHere && found
						? {
								record: found.record,
								withheld: found.withheld,
								locked: found.locked,
								labels: found.labels,
								available: found.available
							}
						: null;
				const question = asked?.resource === resourceName ? asked : NOTHING_ASKED;
				const { open, turn } = question;
				const isLive = live !== null && live.record.id === question.row?.record.id;
				const shared = { docks: isDocked(resourceName), person };
				const parent = isHere ? navigation.parentOf(place.route, person) : undefined;
				return [
					Form(h, {
						key: `action ${resourceName}`,
						props: {
							open,
							turn,
							action: question.action,
							row: isLive ? live : question.row,
							given: {},
							...shared
						},
						onEmit: {
							Saved: ({ change, stays }) => AppMessage.SavedAction({ change, stays }),
							Closed: () => AppMessage.ClosedAction(),
							Released: () => undefined,
							Settled: () => AppMessage.Settled()
						}
					}),
					Form(h, {
						key: `form ${resourceName} ${form.jumps}`,
						props: {
							open: isHere && editing,
							turn: form.turn,
							action: (isHere && formAction?.actionName) || null,
							row: live,
							given: parent
								? { [parent.through]: { id: parent.id, label: pageTitle(model, person) } }
								: {},
							...shared
						},
						onEmit: {
							Saved: ({ change, stays }) => AppMessage.SavedForm({ change, stays }),
							Closed: () => AppMessage.ClosedForm(),
							Released: () => AppMessage.ReleasedForm(),
							Settled: () => AppMessage.Settled()
						}
					})
				];
			};

			const listHref = (resource: string) => routes.print(listBefore(resource, lists));
			const surfaced = new Set([
				resourceIn(place.route),
				resourceIn(page),
				behind,
				...listed.map(({ resource }) => resource.resourceName)
			]);
			const shell = () =>
				Shell(h, {
					props: {
						title,
						home: navigation.homeHref(person),
						root: 'Admin',
						parents: [
							...(pages && spot && docks
								? [
										{
											label: pages.kit.title,
											href: pages.kit.mayOpen(person, 'list') ? listHref(spot.resource) : null
										}
									]
								: []),
							...(formPage ? [{ label: here, href: routes.print(page), lang }] : [])
						],
						page: formPage ? (isNew ? 'New' : formPage.title) : here,
						lang: formPage ? undefined : lang,
						slow,
						covered: (formPage ?? actionPage) !== undefined,
						sidebar,
						links: [
							...navigation
								.boardsFor(person)
								.slice(0, 1)
								.map(({ href }) => ({
									label: navigation.dashboardTitle(person),
									href,
									active: navigation.boardAt(page) !== undefined,
									icon: LayoutDashboardIcon,
									group: ''
								})),
							...[...desks].flatMap(([resource, { entry, icon = Table2Icon }]) =>
								entry.mayOpen(person, 'list')
									? [
											{
												label: entry.title,
												href: entry.listHref,
												active: spot?.resource === resource,
												icon,
												group: entry.resource.group ?? ''
											}
										]
									: []
							)
						],
						account: { name, detail, initials: initialsOf(name), signOut }
					},
					slots: {
						content: [content()],
						panel: [...desks].flatMap(([resource, desk]) =>
							surfaced.has(resource) ? surfacesOf(desk.pages()) : []
						)
					}
				});
			return ToastProvider(h, {
				view: (toaster) =>
					h.div.class('contents').children(
						h.div.class('sr-only').attrs({ 'aria-live': 'polite', lang }).children(here),
						shell(),
						[...desks].map(([resource, desk]) => read.has(resource) && currentOf(resource, desk)),
						Toaster(h, toaster)
					)
			});
		}
	});
};
