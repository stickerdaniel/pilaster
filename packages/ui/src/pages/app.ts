import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Head, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { Table2Icon, Toaster, ToastProvider, type IconData } from '#repo/components';
import { initialsOf } from '#repo/fields';
import { refusalIn } from '../resource/resource-queries.ts';
import { SignedInApp, SignOut } from '../session/gate.ts';
import { Shell } from '../shell.ts';
import { AvailableResult, FoundResult, type currentOf } from './current.ts';
import { AnyRow, surfaceTitle, type Entry, type Kit, type PageEvents } from './kit.ts';
import type { listPageOf } from './list-page.ts';
import { navigationOf, opensForm, recordIn, resourceIn } from './navigation.ts';
import type { recordFormOf } from './record-form.ts';
import type { recordPageOf } from './record-page.ts';
import { routeTo, RouteValue, SIGN_OUT, spotOf, type AnyRoutes } from './routes.ts';
import { SavedChange } from './saved.ts';

export interface Pages {
	readonly kit: Kit;
	readonly Current: ReturnType<typeof currentOf>;
	readonly ListPage: ReturnType<typeof listPageOf>['ListPage'];
	readonly ListAhead: ReturnType<typeof listPageOf>['ListAhead'];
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

const NOTHING_ASKED = { open: false, turn: 0, action: null, row: null };

const closed = (asked: typeof Asked.Type | null) => asked && { ...asked, open: false };

export const appOf = (
	{ title, account }: { readonly title: string; readonly account: (person: string) => Account },
	routes: AnyRoutes,
	desks: ReadonlyMap<string, Desk>
) => {
	const entries = new Map([...desks].map(([name, { entry }]) => [name, entry]));
	const navigation = navigationOf(routes, entries);
	const { samePage, sameRoute } = navigation;
	const titled = (page: string) => `${page} - ${title}`;
	const pagesAt = (route: RouteValue) => desks.get(resourceIn(route) ?? '')?.pages();
	const signOut = routes.print({ _tag: SIGN_OUT, params: {}, search: {} });
	const replaceWith = (route: RouteValue) => Router.replace(routes, route).pipe(Command.asNoop);

	const AppModel = Schema.Struct({
		place: Place,
		page: RouteValue,
		next: Schema.NullOr(Place),
		record: Schema.NullOr(
			Schema.Struct({ resource: Schema.String, id: Schema.String, result: FoundResult })
		),
		available: Schema.NullOr(Schema.Struct({ resource: Schema.String, result: AvailableResult })),
		slow: Schema.Boolean,
		lists: Schema.Record(Schema.String, RouteValue),
		listIsBefore: Schema.Boolean,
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
		landings: Schema.Int,
		leaving: Schema.String
	});
	type AppModel = typeof AppModel.Type;

	const AppMessage = UiSchema.TaggedEnum({
		ChangedRoute: { place: Place, popped: Schema.Boolean },
		ReadRecord: { resource: Schema.String, id: Schema.String, result: FoundResult },
		ReadAvailable: { resource: Schema.String, result: AvailableResult },
		WaitedForNext: {},
		AskedForAction: {
			resource: Schema.String,
			action: Schema.String,
			row: Schema.NullOr(AnyRow)
		},
		OpenedForm: { resource: Schema.String, id: Schema.NullOr(Schema.String) },
		AllowedForm: {},
		RefusedForm: {},
		SavedAction: { change: Schema.NullOr(SavedChange) },
		SavedForm: { change: Schema.NullOr(SavedChange), stays: Schema.Boolean },
		ClosedAction: {},
		ClosedForm: {},
		ReleasedForm: {},
		Settled: {}
	});

	const recordAt = ({ record }: Pick<AppModel, 'record'>, route: RouteValue) => {
		const spot = recordIn(route);
		return spot && record?.resource === spot.resource && record.id === spot.id ? record : null;
	};

	const availableAt = ({ available }: Pick<AppModel, 'available'>, route: RouteValue) =>
		available?.resource === resourceIn(route) ? available : null;

	const arrive = (
		model: AppModel,
		place: typeof Place.Type,
		person: string,
		behind?: RouteValue | null
	): AppModel => {
		const trail = navigation.arrive(model, place, person, behind);
		const isForm = opensForm(place.route);
		const isNewForm = isForm && !sameRoute(place.route, model.place.route);
		return {
			...model,
			...trail,
			next: null,
			record: recordAt(model, place.route),
			available: availableAt(model, place.route),
			slow: false,
			form: isNewForm
				? {
						turn: model.form.turn + 1,
						jumps: model.form.jumps + (opensForm(model.place.route) ? 1 : 0),
						held: false,
						closing: false
					}
				: { ...model.form, closing: false },
			asked: samePage(trail.page, model.page) && !isForm ? model.asked : closed(model.asked)
		};
	};

	const foundAt = (model: AppModel, route: RouteValue) => {
		const record = recordAt(model, route);
		return record && Option.getOrNull(AsyncResult.value(record.result));
	};

	const listBefore = (resource: string, lists: AppModel['lists']) =>
		lists[resource] ?? navigation.listOf(resource);

	const isGone = (model: AppModel, route: RouteValue) => {
		const record = recordAt(model, route);
		return record !== null && Option.contains(AsyncResult.value(record.result), null);
	};

	const aloneAt = (model: AppModel, route: RouteValue) => {
		const available = availableAt(model, route);
		return available && Option.getOrNull(AsyncResult.value(available.result));
	};

	const verdictOn = (model: AppModel, route: RouteValue): 'allowed' | 'refused' | undefined => {
		const kit = pagesAt(route)?.kit;
		if (!kit || !opensForm(route)) return undefined;
		const isNew = recordIn(route) === undefined;
		const result: AsyncResult.AsyncResult<object | null, { readonly _tag: string }> | undefined = (
			isNew ? availableAt(model, route) : recordAt(model, route)
		)?.result;
		if (!result || result.waiting) return undefined;
		if (refusalIn(result)) return 'refused';
		if (!AsyncResult.isSuccess(result)) return undefined;
		const found = foundAt(model, route);
		const alone = aloneAt(model, route);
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
		const found = foundAt(model, route);
		return found && kit.update && !found.removed
			? surfaceTitle(kit.update, kit, kit.titleOf(found, person))
			: null;
	};

	const pageTitle = (model: AppModel, person: string) => {
		const { page, place } = model;
		const kit = pagesAt(page)?.kit;
		if (!kit) return 'Page not found';
		if (recordIn(page) === undefined) return kit.title;
		const found = foundAt(model, place.route);
		return found ? kit.titleOf(found, person) : kit.one;
	};

	const prefetched = [...desks.keys()].flatMap((resource) => [
		routeTo(resource, 'list')._tag,
		routeTo(resource, 'record')._tag
	]);
	const pagesAhead = (person: string) => (route: RouteValue) => {
		const [pages, id] = [pagesAt(route), recordIn(route)?.id];
		const blank = { saved: [], landings: 0, person };
		if (!pages) return [];
		return id === undefined
			? [Router.page(pages.ListAhead, { ...blank, route, available: null })]
			: [Router.page(pages.RecordPage, { ...blank, id, covered: false })];
	};

	return Html.component({
		name: 'App',
		props: SignedInApp.props,
		model: AppModel,
		message: AppMessage
	}).make({
		init: ($) => {
			const { person, url, index } = $.props;
			const route = navigation.parse(url);
			const model: AppModel = {
				...navigation.start({ route, index }, person),
				next: null,
				record: null,
				available: null,
				slow: false,
				form: { turn: 1, jumps: 0, held: false, closing: false },
				asked: null,
				saved: [],
				landings: 0,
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
						record: recordAt(model, route),
						slow: false,
						leaving: model.next ? model.leaving : pageTitle(model, person)
					});
				const arrived = arrive(model, place, person);
				return samePage(arrived.page, model.page) ? arrived : $.set(arrived).viewTransition();
			},
			ReadRecord: ($, record) => {
				const { resource, id, result } = record;
				const model = { ...$.model, record: { resource, id, result } };
				if (!model.next || !recordAt(model, model.next.route) || AsyncResult.isInitial(result))
					return model;
				if (opensForm(model.next.route) && result.waiting) return model;
				const found = AsyncResult.isSuccess(result) ? result.value : null;
				const behind = found && !found.removed ? model.page : null;
				const arrived = arrive(model, model.next, $.props.person, behind);
				return model.slow || samePage(arrived.page, model.page)
					? arrived
					: $.set(arrived).viewTransition();
			},
			ReadAvailable: ($, { resource, result }) =>
				$.set({ ...$.model, available: { resource, result } }),
			WaitedForNext: ($) => $.set({ ...$.model, slow: true }),
			AskedForAction: ($, { resource, action, row }) =>
				$.set({
					...$.model,
					asked: { resource, action, row, turn: ($.model.asked?.turn ?? 0) + 1, open: true }
				}),
			OpenedForm: ($, { resource, id }) =>
				$.run(
					Router.push(
						routes,
						id === null ? routeTo(resource, 'new') : routeTo(resource, 'edit', { id })
					).pipe(Command.asNoop)
				),
			AllowedForm: ($) => $.set({ ...$.model, form: { ...$.model.form, held: true } }),
			RefusedForm: ($) => $.run(replaceWith($.model.page)),
			SavedAction: ($, { change }) =>
				$.set({
					...$.model,
					saved: [...$.model.saved, ...(change ? [change] : [])],
					asked: closed($.model.asked)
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
				const { place, page, lists, listIsBefore, saved, landings } = $.model;
				const shown = recordIn(page);
				const gone =
					shown &&
					samePage(place.route, page) &&
					(isGone($.model, page) ||
						saved.some(
							({ resource, id, record }) =>
								record === null && resource === shown.resource && id === shown.id
						));
				if (!gone) return $.set({ ...$.model, landings: landings + 1 });
				return listIsBefore
					? $.run(Router.Back.make({}).pipe(Command.asNoop))
					: $.run(replaceWith(listBefore(shown.resource, lists)));
			}
		},
		subscriptions: ({ model, props: { person } }) => {
			const { place, next, slow, form } = model;
			const verdict = !next && !form.held && !form.closing && verdictOn(model, place.route);
			const found = foundAt(model, place.route);
			const spot = recordIn(place.route);
			return [
				Router.subscription(routes, (next ?? place).route, (route, { action, index }) =>
					AppMessage.ChangedRoute({ place: { route, index }, popped: action === 'pop' })
				),
				Router.prefetch(
					routes,
					Object.fromEntries(prefetched.map((tag) => [tag, pagesAhead(person)]))
				),
				spot &&
					found &&
					Subscription.make(
						'live',
						`${spot.resource} ${spot.id}`,
						() => pagesAt(place.route)?.kit.follow(spot.id, found) ?? Stream.never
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
			const { place, page, next, slow, lists, behind, form, asked, saved, landings, leaving } =
				model;
			const spot = spotOf(page);
			const pages = pagesAt(page);
			const editing = showsForm(model);
			const found = foundAt(model, place.route);
			const docks = spot?.screen === 'record';
			const { name, detail } = account(person);
			const changes = saved.filter(({ resource }) => resource === spot?.resource);

			const onEmit = (resource: string) => ({
				Asked: ({ action, row }: Extract<PageEvents, { readonly _tag: 'Asked' }>) =>
					AppMessage.AskedForAction({ resource, action, row }),
				OpenedForm: ({ id }: Extract<PageEvents, { readonly _tag: 'OpenedForm' }>) =>
					AppMessage.OpenedForm({ resource, id })
			});

			const content = () => {
				if (!pages || !spot)
					return h.p
						.class('p-4 text-muted-foreground lg:p-6')
						.children('This page does not exist.');
				const props = { saved: changes, landings, person };
				const key = routes.printPath(page);
				if (spot.id === undefined)
					return pages.ListPage(h, {
						key,
						props: { ...props, route: page, available: aloneAt(model, page) },
						onEmit: onEmit(spot.resource)
					});
				const action = asked?.open ? pages.kit.actionNamed(asked.action) : undefined;
				return pages.RecordPage(h, {
					key,
					props: {
						...props,
						id: spot.id,
						covered: editing || (action !== undefined && pages.kit.shapeOf(action) !== 'dialog')
					},
					onEmit: onEmit(spot.resource)
				});
			};

			const target = (next ?? place).route;
			const currentOf = (resource: string, { entry, pages }: Desk) => {
				const spot = recordIn(target);
				const id = spot?.resource === resource ? spot.id : null;
				return pages().Current(h, {
					key: `current ${resource}`,
					props: {
						id: entry.mayOpen(person, 'record') ? id : null,
						alone: resourceIn(place.route) === resource && entry.mayOpen(person, 'list')
					},
					onEmit: {
						ReadRecord: ({ result }) =>
							id === null ? undefined : AppMessage.ReadRecord({ resource, id, result }),
						ReadAvailable: ({ result }) => AppMessage.ReadAvailable({ resource, result })
					}
				});
			};
			const read = new Set([resourceIn(target), resourceIn(place.route)]);

			const surfacesOf = ({ kit, Form }: Pages) => {
				const { resourceName } = kit.resource;
				const isHere = resourceIn(place.route) === resourceName;
				const action = spotOf(place.route)?.screen === 'new' ? kit.create : kit.update;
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
				return [
					Form(h, {
						key: `action ${resourceName}`,
						props: {
							open,
							turn,
							action: question.action,
							row: isLive ? live : question.row,
							docks,
							person
						},
						onEmit: {
							Saved: ({ change }) => AppMessage.SavedAction({ change }),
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
							action: action?.actionName ?? null,
							row: live,
							docks,
							person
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
			const surfaced = new Set([resourceIn(place.route), behind]);
			const shell = () =>
				Shell(h, {
					props: {
						title,
						home: navigation.homeHref(person),
						root: 'Admin',
						parents:
							pages && spot && docks
								? [
										{
											label: pages.kit.title,
											href: pages.kit.mayOpen(person, 'list') ? listHref(spot.resource) : null
										}
									]
								: [],
						page: next ? leaving : pageTitle(model, person),
						slow,
						sidebar,
						links: [...desks].flatMap(([resource, { entry, icon = Table2Icon }]) =>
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
						),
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
						shell(),
						[...desks].map(([resource, desk]) => read.has(resource) && currentOf(resource, desk)),
						Toaster(h, toaster)
					)
			});
		}
	});
};
