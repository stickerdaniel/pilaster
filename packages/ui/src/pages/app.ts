import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Head, type Query, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { Table2Icon, Toaster, ToastProvider, type IconData } from '#repo/components';
import { initialsOf } from '#repo/fields';
import { refusalIn } from '../resource/resource-queries.ts';
import { SignedInApp, SignOut } from '../session/gate.ts';
import { Shell } from '../shell.ts';
import { AnyRow, surfaceTitle, type Kit, type PageEvents } from './kit.ts';
import type { listPageOf } from './list-page.ts';
import { navigationOf, opensForm, recordIn, resourceIn } from './navigation.ts';
import type { recordFormOf } from './record-form.ts';
import type { recordPageOf } from './record-page.ts';
import { routeTo, RouteValue, SIGN_OUT, spotOf, type AnyRoutes } from './routes.ts';
import { SavedChange } from './saved.ts';

export interface Desk {
	readonly kit: Kit;
	readonly icon: IconData | undefined;
	readonly ListPage: ReturnType<typeof listPageOf>['ListPage'];
	readonly ListAhead: ReturnType<typeof listPageOf>['ListAhead'];
	readonly RecordPage: ReturnType<typeof recordPageOf>;
	readonly Form: ReturnType<typeof recordFormOf>;
}

export interface Account {
	readonly name: string;
	readonly detail: string;
}

type Reads = Kit['queries'];
type FoundResult = Query.Result<Reads['ReadRecord']>;
type AvailableResult = Query.Result<Reads['ReadAvailable']>;
type Results = Readonly<Record<string, unknown>>;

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
	const kits = new Map([...desks].map(([name, { kit }]) => [name, kit]));
	const navigation = navigationOf(routes, kits);
	const { samePage, sameRoute } = navigation;
	const titled = (page: string) => `${page} - ${title}`;
	const deskAt = (route: RouteValue) => desks.get(resourceIn(route) ?? '');
	const signOut = routes.print({ _tag: SIGN_OUT, params: {}, search: {} });
	const replaceWith = (route: RouteValue) => Router.replace(routes, route).pipe(Command.asNoop);

	const AppModel = Schema.Struct({
		place: Place,
		page: RouteValue,
		next: Schema.NullOr(Place),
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
		LoadedNext: {},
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

	const foundAt = (results: Results, route: RouteValue) => {
		const spot = recordIn(route);
		const result = spot && (results[`record ${spot.resource}`] as FoundResult | undefined);
		return result && { result, found: Option.getOrNull(AsyncResult.value(result)) };
	};

	const listBefore = (resource: string, lists: AppModel['lists']) =>
		lists[resource] ?? navigation.listOf(resource);

	const isGone = (results: Results, route: RouteValue) => {
		const row = foundAt(results, route);
		return row !== undefined && Option.contains(AsyncResult.value(row.result), null);
	};

	const aloneAt = (results: Results, route: RouteValue) =>
		Option.getOrNull(
			AsyncResult.value(results[`available ${resourceIn(route)}`] as AvailableResult)
		);

	const verdictOn = (results: Results, route: RouteValue): 'allowed' | 'refused' | undefined => {
		const kit = deskAt(route)?.kit;
		if (!kit || !opensForm(route)) return undefined;
		const row = foundAt(results, route);
		const alone = results[`available ${kit.resource.resourceName}`] as AvailableResult;
		const result: AsyncResult.AsyncResult<object | null, { readonly _tag: string }> = row
			? row.result
			: alone;
		if (result.waiting) return undefined;
		if (refusalIn(result)) return 'refused';
		if (!AsyncResult.isSuccess(result)) return undefined;
		const answer = result.value;
		const editable = row?.found?.removed ? undefined : row?.found?.available;
		const offer = row ? editable && kit.updateOffer(editable) : answer && kit.createOffer(answer);
		return offer && offer.reason === undefined ? 'allowed' : 'refused';
	};

	const showsForm = ({ place: { route }, next, form }: AppModel, results: Results) =>
		opensForm(route) &&
		next === null &&
		!form.closing &&
		(form.held || verdictOn(results, route) === 'allowed');

	const formTitle = (route: RouteValue, results: Results, person: string) => {
		const kit = deskAt(route)?.kit;
		if (!kit || !opensForm(route)) return null;
		if (spotOf(route)?.screen === 'new') return `New ${kit.noun.one}`;
		const found = foundAt(results, route)?.found;
		return found && kit.update && !found.removed
			? surfaceTitle(kit.update, kit, kit.titleOf(found, person))
			: null;
	};

	const pageTitle = ({ page, place: { route } }: AppModel, results: Results, person: string) => {
		const kit = deskAt(page)?.kit;
		if (!kit) return 'Page not found';
		if (recordIn(page) === undefined) return kit.title;
		const found = foundAt(results, route)?.found;
		return found ? kit.titleOf(found, person) : kit.one;
	};

	interface Current {
		readonly model: AppModel;
		readonly props: typeof SignedInApp.props.Type;
	}

	const queriesOfDesk = ({ kit }: Desk) => {
		const { resourceName } = kit.resource;
		return {
			[`record ${resourceName}`]: {
				query: kit.queries.ReadRecord,
				args: ({ model: { place, next }, props: { person } }: Current) => {
					const spot = recordIn((next ?? place).route);
					return spot?.resource === resourceName && kit.mayOpen(person, 'record')
						? { id: spot.id }
						: undefined;
				},
				dropPrevious: true,
				onChange: (result: FoundResult) =>
					AsyncResult.isInitial(result) ? undefined : AppMessage.LoadedNext()
			},
			[`available ${resourceName}`]: {
				query: kit.queries.ReadAvailable,
				args: ({ model: { place }, props: { person } }: Current) =>
					resourceIn(place.route) === resourceName && kit.mayOpen(person, 'list') ? {} : undefined
			}
		};
	};

	const queries = Object.assign({}, ...[...desks.values()].map(queriesOfDesk)) as ReturnType<
		typeof queriesOfDesk
	>;

	return Html.component({
		name: 'App',
		props: SignedInApp.props,
		model: AppModel,
		message: AppMessage,
		queries
	}).make({
		init: ($) => {
			const { person, url, index } = $.props;
			const route = navigation.parse(url);
			const model: AppModel = {
				...navigation.start({ route, index }, person),
				next: null,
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
						slow: false,
						leaving: model.next ? model.leaving : pageTitle(model, $.queries, person)
					});
				const arrived = arrive(model, place, person);
				return samePage(arrived.page, model.page) ? arrived : $.set(arrived).viewTransition();
			},
			LoadedNext: ($) => {
				const { model } = $;
				if (!model.next) return model;
				const row = foundAt($.queries, model.next.route);
				if (opensForm(model.next.route) && row?.result.waiting) return model;
				const found = row && AsyncResult.isSuccess(row.result) ? row.found : null;
				const behind = found && !found.removed ? model.page : null;
				const arrived = arrive(model, model.next, $.props.person, behind);
				return model.slow || samePage(arrived.page, model.page)
					? arrived
					: $.set(arrived).viewTransition();
			},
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
				if (isGone($.queries, page))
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
					(isGone($.queries, page) ||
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
		subscriptions: ({ model: { place, next, slow, form }, queries, props: { person } }) => {
			const verdict = !next && !form.held && !form.closing && verdictOn(queries, place.route);
			const found = foundAt(queries, place.route)?.found;
			const spot = recordIn(place.route);
			return [
				Router.subscription(routes, (next ?? place).route, (route, { action, index }) =>
					AppMessage.ChangedRoute({ place: { route, index }, popped: action === 'pop' })
				),
				Router.prefetch(
					routes,
					Object.fromEntries(
						Object.keys(routes.routes).map((tag) => [
							tag,
							(route: RouteValue) => {
								const [desk, spot] = [deskAt(route), spotOf(route)];
								const blank = { saved: [], landings: 0, person };
								if (desk && spot?.screen === 'list')
									return [Router.page(desk.ListAhead, { ...blank, route, available: null })];
								return desk && spot?.screen === 'record' && spot.id !== undefined
									? [Router.page(desk.RecordPage, { ...blank, id: spot.id, covered: false })]
									: [];
							}
						])
					)
				),
				spot &&
					found &&
					Subscription.make(
						'live',
						`${spot.resource} ${spot.id}`,
						() => deskAt(place.route)?.kit.follow(spot.id, found) ?? Stream.never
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
		head: ({ model: { place }, queries, props: { person } }) => {
			const form = formTitle(place.route, queries, person);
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
			const desk = deskAt(page);
			const editing = showsForm(model, h.queries);
			const found = foundAt(h.queries, place.route)?.found ?? null;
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
				if (!desk || !spot)
					return h.p
						.class('p-4 text-muted-foreground lg:p-6')
						.children('This page does not exist.');
				const props = { saved: changes, landings, person };
				const key = routes.printPath(page);
				if (spot.id === undefined)
					return desk.ListPage(h, {
						key,
						props: { ...props, route: page, available: aloneAt(h.queries, page) },
						onEmit: onEmit(spot.resource)
					});
				const action = asked?.open ? desk.kit.actionNamed(asked.action) : undefined;
				return desk.RecordPage(h, {
					key,
					props: {
						...props,
						id: spot.id,
						covered: editing || (action !== undefined && desk.kit.shapeOf(action) !== 'dialog')
					},
					onEmit: onEmit(spot.resource)
				});
			};

			const surfacesOf = ({ kit, Form }: Desk) => {
				const { resourceName } = kit.resource;
				const isHere = resourceIn(place.route) === resourceName;
				const action = spotOf(place.route)?.screen === 'new' ? kit.create : kit.update;
				const live =
					isHere && found
						? {
								record: found.record,
								withheld: found.withheld,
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
						home: routes.print(navigation.homeOf(person)),
						root: 'Admin',
						parents:
							desk && spot && docks
								? [
										{
											label: desk.kit.title,
											href: desk.kit.mayOpen(person, 'list') ? listHref(spot.resource) : null
										}
									]
								: [],
						page: next ? leaving : pageTitle(model, h.queries, person),
						slow,
						sidebar,
						links: [...desks].flatMap(([resource, { kit, icon = Table2Icon }]) =>
							kit.mayOpen(person, 'list')
								? [
										{
											label: kit.title,
											href: kit.listHref,
											active: spot?.resource === resource,
											icon,
											group: kit.resource.group ?? ''
										}
									]
								: []
						),
						account: { name, detail, initials: initialsOf(name), signOut }
					},
					slots: {
						content: [content()],
						panel: [...desks].flatMap(([resource, desk]) =>
							surfaced.has(resource) ? surfacesOf(desk) : []
						)
					}
				});
			return ToastProvider(h, {
				view: (toaster) => h.div.class('contents').children(shell(), Toaster(h, toaster))
			});
		}
	});
};
