import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Head, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { Toaster, ToastProvider } from '#repo/components/internal';
import { linksOf, type AnyAction } from '#repo/core/internal';
import { initialsOf } from '#repo/fields/internal';
import { changesAfter } from '../action/changes.ts';
import { ReadAnswer, ReadPulse, RefreshRows } from '../resource/panel-queries.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import { SignedInApp, SignOut } from '../session/gate.ts';
import { Shell } from '../shell.ts';
import { contentOf, PAGE_ITSELF, type ListOnPage } from './content.ts';
import { AvailableResult, FoundResult } from './current.ts';
import type { dashboardPageOf } from './dashboard-page.ts';
import type { Desk } from './desk.ts';
import { AnyRow, surfaceTitle, type Board, type Kit } from './kit.ts';
import { menuOf } from './menu.ts';
import { navigationOf, opensForm, recordIn, resourceIn } from './navigation.ts';
import type { OwnPage } from './own-page.ts';
import { previewsOf } from './preview.ts';
import { KeepFolded } from './record-lists.ts';
import { routeTo, RouteValue, SIGN_OUT, spotOf, type AnyRoutes } from './routes.ts';
import { applySaved, SavedChange } from './saved.ts';
import { EndedRun, Many } from './selection.ts';
import { surfaces } from './surfaces.ts';

export interface Account {
	readonly name: string;
	readonly detail: string;
	readonly links?: ReadonlyArray<{ readonly title: string; readonly href: string }>;
}

const Asked = Schema.Struct({
	resource: Schema.String,
	action: Schema.String,
	row: Schema.NullOr(AnyRow),
	many: Schema.NullOr(Many),
	turn: Schema.Int,
	open: Schema.Boolean
});

const OnPage = {
	resource: Schema.String,
	opener: Schema.String,
	page: Schema.String
};
const GoingRun = Schema.Struct({
	...OnPage,
	id: Schema.String,
	ids: Schema.NullOr(Schema.Array(Schema.String))
});
const Ended = Schema.Struct({ ...OnPage, ...EndedRun.fields });

const Place = Schema.Struct({ route: RouteValue, index: Schema.Int });

const RecordRead = Schema.Struct({
	resource: Schema.String,
	id: Schema.String,
	result: FoundResult
});

const closed = (asked: typeof Asked.Type | null) => asked && { ...asked, open: false };

export const appOf = (
	{
		title,
		account,
		footer
	}: {
		readonly title: string;
		readonly account: (person: string) => Account;
		readonly footer: string | undefined;
	},
	routes: AnyRoutes,
	desks: ReadonlyMap<string, Desk>,
	{
		boards,
		page: boardPage
	}: {
		readonly boards: readonly Board[];
		readonly page: () => ReturnType<typeof dashboardPageOf>;
	},
	ownPages: readonly OwnPage[]
) => {
	const entries = new Map([...desks].map(([name, { entry }]) => [name, entry]));
	const navigation = navigationOf(routes, entries, boards, ownPages);
	const { samePage, sameRoute } = navigation;
	const menu = menuOf(navigation, desks);
	const content = contentOf({ desks, routes, navigation, boardPage });
	const Previews = previewsOf(desks);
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
		going: Schema.Array(GoingRun),
		ended: Schema.Array(Ended),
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
			many: Schema.NullOr(Many),
			opener: Schema.String
		},
		OpenedForm: { route: RouteValue, opener: Schema.String },
		ToggledList: { list: Schema.String },
		AllowedForm: {},
		RefusedForm: {},
		SavedAction: { change: Schema.NullOr(SavedChange), stays: Schema.Boolean },
		SavedForm: { change: Schema.NullOr(SavedChange), stays: Schema.Boolean },
		StartedRun: { id: Schema.String },
		ReadAnswers: {},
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

	const listsOn = (page: RouteValue, person: string): readonly ListOnPage[] => {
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
		const own = navigation.ownPageAt(page, person);
		if (own) return own.title;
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
	const ownPageAhead = (person: string) => (route: RouteValue) => {
		const own = navigation.ownPageAt(route, person);
		return own ? [Router.page(own.view, { person })] : [];
	};
	const pagesAhead = (person: string) => (route: RouteValue) => {
		const [pages, id] = [pagesAt(route), recordIn(route)?.id];
		const blank = { saved: [], landings: 0, person };
		if (!pages) return [];
		return id === undefined
			? [Router.page(pages.ListAhead, { ...blank, route, available: null, ended: [] })]
			: [Router.page(pages.RecordPage, { ...blank, id, lists: [], covered: false })];
	};

	return Html.component({
		name: 'App',
		props: SignedInApp.props,
		model: AppModel,
		message: AppMessage,
		queries: {
			pulse: {
				query: ReadPulse,
				args: ({ model: { going } }) =>
					going.length > 0 ? { desk: null, awaited: going.map(({ id }) => id) } : undefined
			},
			answers: {
				queryMany: ReadAnswer,
				args: ({ model: { going }, queries: { pulse } }) => {
					const runs = Option.getOrUndefined(AsyncResult.value(pulse))?.runs ?? [];
					return going.flatMap(({ id }) =>
						runs.some((run) => run.id === id && run.stands._tag === 'Ended') ? [{ id }] : []
					);
				},
				onChange: () => AppMessage.ReadAnswers()
			}
		}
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
				going: [],
				ended: [],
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
			AskedForAction: ($, { resource, action, row, many, opener }) =>
				$.set({
					...$.model,
					opener,
					asked: {
						resource,
						action,
						row,
						many,
						turn: ($.model.asked?.turn ?? 0) + 1,
						open: true
					}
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
			StartedRun: ($, { id }) => {
				const { asked, opener, page, going } = $.model;
				if (!asked?.many) return $.model;
				const { resource, many } = asked;
				const ids = 'ids' in many.chosen ? many.chosen.ids : null;
				const run = { id, resource, opener, page: routes.printPath(page), ids };
				return $.set({ ...$.model, going: [...going, run], asked: closed(asked) });
			},
			ReadAnswers: ($) => {
				const over = $.model.going.flatMap((run) => {
					const answer = Option.getOrUndefined(
						Option.flatMap($.queries.answers.get({ id: run.id }), ({ result }) =>
							AsyncResult.value(result)
						)
					);
					if (answer?.stands._tag !== 'Ended') return [];
					const titles = new Map(
						answer.leftOut.flatMap(({ records }) => records.map(({ id, title }) => [id, title]))
					);
					const again = answer.again.map((id) => ({ id, title: titles.get(id) ?? id }));
					return [{ ...run, again }];
				});
				if (over.length === 0) return $.model;
				const isOver = new Set(over.map(({ id }) => id));
				return $.set({
					...$.model,
					going: $.model.going.filter(({ id }) => !isOver.has(id)),
					ended: [...$.model.ended, ...over]
				}).run(
					...[...new Set(over.map(({ resource }) => resource))].map((resource) =>
						RefreshRows.make({ resource }).pipe(Command.asNoop)
					)
				);
			},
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
						...boards.map(({ tag }) => [tag, boardAhead(person)] as const),
						...ownPages.map(({ tag }) => [tag, ownPageAhead(person)] as const)
					])
				),
				spot &&
					found &&
					Subscription.make(
						'live',
						`${spot.resource} ${spot.id}`,
						() => pagesAt(place.route)?.kit.follow(spot.id) ?? Stream.never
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
			const { name, detail, links = [] } = account(person);
			const listed = listsOn(page, person);
			const isDocked = (resource: string) => docks && resource === spot.resource;

			const isAsked = asked?.open && isDocked(asked.resource);
			const askedHere = isAsked ? pages?.kit.actionNamed(asked.action) : undefined;
			const isEdited = editing && isDocked(resourceIn(place.route) ?? '');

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

			const surfacesOf = (resource: string, { pages }: Desk) => {
				const isHere = resourceIn(place.route) === resource;
				const parent = isHere ? navigation.parentOf(place.route, person) : undefined;
				return surfaces(h, pages(), {
					person,
					docks: isDocked(resource),
					found: isHere ? found : null,
					asked: asked?.resource === resource ? asked : null,
					form: {
						open: isHere && editing,
						turn: form.turn,
						jumps: form.jumps,
						action: (isHere && formAction?.actionName) || null,
						given: parent
							? { [parent.through]: { id: parent.id, label: pageTitle(model, person) } }
							: {}
					},
					on: AppMessage
				});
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
						links: menu(page, person),
						account: {
							name,
							detail,
							initials: initialsOf(name),
							signOut,
							links: linksOf({ links })
						},
						footer
					},
					slots: {
						content: [
							content(h, {
								page,
								person,
								saved: model.saved,
								landings,
								folded: model.folded,
								listed,
								covered:
									isEdited ||
									(askedHere !== undefined && pages?.kit.shapeOf(askedHere) !== 'dialog'),
								availableFor: (resource) => aloneOf(model, resource),
								endedFor: (resource, opener) =>
									model.ended.filter(
										(run) =>
											run.resource === resource &&
											run.opener === opener &&
											run.page === routes.printPath(page)
									),
								on: AppMessage
							})
						],
						panel: [...desks].flatMap(([resource, desk]) =>
							surfaced.has(resource) ? surfacesOf(resource, desk) : []
						)
					}
				});
			return ToastProvider(h, {
				view: (toaster) =>
					h.div.class('contents').children(
						h.div.class('sr-only').attrs({ 'aria-live': 'polite', lang }).children(here),
						shell(),
						[...desks].map(([resource, desk]) => read.has(resource) && currentOf(resource, desk)),
						Previews(h, { props: { person, saved: model.saved } }),
						Toaster(h, toaster)
					)
			});
		}
	});
};
