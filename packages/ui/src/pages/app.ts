import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Head, Mount, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead, HtmlSubscription } from 'effect/ui/html';
import { Toaster, ToastProvider } from '#repo/components/internal';
import { linksOf, NOBODY, Opens, SAVED_VIEW, type AnyAction } from '#repo/core/internal';
import { initialsOf } from '#repo/fields/internal';
import { changesAfter, readAt } from '../action/changes.ts';
import { MOVED, MOVING, REMOVED, SAVED } from '../cells/cells.ts';
import { AskedForRun, WantedRun } from '../bell.ts';
import { cellsKeptBy } from '../cells/provider.ts';
import { Downloads } from '../files/downloads.ts';
import type { LogoSource } from '../logo.ts';
import { Presence, Who } from '../resource/here.ts';
import {
	ReadAnswer,
	ReadPulse,
	ReadServed,
	RefreshAll,
	RefreshRows
} from '../resource/panel-queries.ts';
import { idIn } from '../session/person.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import { ReadOwnWaiting, RefreshWaiting } from '../resource/waiting.ts';
import { SignedInApp, SignOut } from '../session/gate.ts';
import { Shell } from '../shell.ts';
import { ARCHIVED, hasSides, searchOf, Side, sideOf } from './archive.ts';
import { contentOf, EDITING, PAGE_ITSELF, type ListOnPage } from './content.ts';
import { AvailableResult, FoundResult } from './current.ts';
import type { DashboardPage } from './dashboard.ts';
import type { Desk, Pages } from './desk.ts';
import { StartedExport } from './exporting.ts';
import { formFallback } from './fallbacks.ts';
import { FindPlace } from './find-place.ts';
import { HoldLinks } from './hold-links.ts';
import {
	AnyRow,
	Before,
	importTitle,
	plainRow,
	surfaceTitle,
	TypedAhead,
	valuesOf,
	weighs,
	type Board,
	type Kit
} from './kit.ts';
import { lateViews, loadViews, OF_VIEWS } from './late-views.ts';
import { menuOf } from './menu.ts';
import { navigationOf, opensForm, readIn, recordIn, resourceIn } from './navigation.ts';
import type { OwnPage } from './own-page.ts';
import {
	Choice,
	columnsOf,
	Keep,
	Kept,
	keptAfter,
	keptWith,
	LETTERS,
	lettersIn,
	OtherTabs,
	viewsOf
} from './person-store.ts';
import { previewsOf } from './preview.ts';
import { KeepFolded } from './record-lists.ts';
import { parseRoute, routeTo, RouteValue, SIGN_OUT, spotOf, type AnyRoutes } from './routes.ts';
import { applySaved, SavedChange } from './saved.ts';
import { searchBoxOf } from './search-box.ts';
import { EndedOnPage, GoingRun, Many, Named, OnPage } from './selection.ts';
import { withWaiting } from './waiting.ts';

export interface Account {
	readonly name: string;
	readonly detail: string;
	readonly links?: ReadonlyArray<{ readonly title: string; readonly href: string }>;
}

const Asked = Schema.Struct({
	...OnPage,
	turn: Schema.Int,
	tries: Schema.Int,
	sends: Schema.Boolean,
	open: Schema.Boolean,
	weighs: Schema.optional(Schema.Boolean),
	undoes: Schema.optional(Schema.Boolean),
	action: Schema.String,
	row: Schema.NullOr(AnyRow),
	many: Schema.NullOr(Many)
});
type Asked = typeof Asked.Type;
const Undo = Schema.Struct({
	...OnPage,
	turn: Schema.Int,
	action: Schema.String,
	row: Schema.NullOr(AnyRow)
});

const Back = Schema.Struct({ turn: Schema.Int, change: SavedChange, before: Before });

const Place = Schema.Struct({ route: RouteValue, index: Schema.Int });
const AT_REST = { closing: false, goesBack: false, lands: false };

const RecordRead = Schema.Struct({
	resource: Schema.String,
	id: Schema.String,
	result: FoundResult
});

export const appOf = (
	{
		title,
		logo,
		account,
		footer,
		showsWhoIsHere
	}: {
		readonly title: string;
		readonly logo: LogoSource | undefined;
		readonly account: (person: string) => Account;
		readonly footer: string | undefined;
		readonly showsWhoIsHere: boolean;
	},
	routes: AnyRoutes,
	desks: ReadonlyMap<string, Desk>,
	{
		boards,
		Page: BoardPage
	}: {
		readonly boards: readonly Board[];
		readonly Page: DashboardPage;
	},
	ownPages: readonly OwnPage[]
) => {
	const entries = new Map([...desks].map(([name, { entry }]) => [name, entry]));
	const navigation = navigationOf(routes, entries, boards, ownPages);
	const { samePage, sameRoute } = navigation;
	const menu = menuOf(navigation, desks);
	const content = contentOf({ desks, routes, navigation, BoardPage });
	const Previews = previewsOf(desks);
	const CellsKept = cellsKeptBy((resource) => desks.get(resource)?.pages().kit);
	const SearchBox = searchBoxOf(desks, routes, navigation);
	const RunsTool = Component.lazy('RunsTool', () =>
		import('./runs-tool.ts').then(({ runsToolOf }) => runsToolOf(desks))
	);
	const Undoes = Component.lazy('Undoes', () =>
		import('../action/undo.ts').then(({ undoesWith }) =>
			undoesWith((resource) => desks.get(resource)?.pages().kit)
		)
	);
	const titled = (page: string) => `${page} - ${title}`;
	const pagesAt = (route: RouteValue) => {
		const spot = spotOf(route);
		return desks.get(spot?.resource ?? '')?.pages(spot?.lens);
	};
	const signOut = routes.print({ _tag: SIGN_OUT, params: {}, search: {} });
	const replaceWith = (route: RouteValue) => Router.replace(routes, route).pipe(Command.asNoop);

	const WantedFields = {
		AskedForAction: {
			resource: Schema.String,
			action: Schema.String,
			row: Schema.NullOr(AnyRow),
			many: Schema.NullOr(Many),
			opener: Schema.String
		},
		OpenedForm: {
			route: RouteValue,
			opener: Schema.String,
			typed: Schema.optional(TypedAhead)
		},
		FollowedLink: { route: RouteValue }
	};
	const Wanted = UiSchema.TaggedEnum(WantedFields);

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
		isPageLost: Schema.Boolean,
		form: Schema.Struct({
			turn: Schema.Int,
			jumps: Schema.Int,
			held: Schema.Boolean,
			closing: Schema.Boolean,
			goesBack: Schema.Boolean,
			lands: Schema.Boolean
		}),
		wanted: Schema.NullOr(Wanted),
		typed: Schema.optional(TypedAhead),
		placed: Schema.Array(Schema.String),
		asked: Schema.Array(Asked),
		turns: Schema.Int,
		undos: Schema.Array(Undo),
		undone: Schema.Int,
		restores: Schema.Int,
		back: Schema.NullOr(Back),
		backs: Schema.Int,
		pressed: Schema.Struct({ count: Schema.Int, turn: Schema.Int }),
		hasViews: Schema.Boolean,
		saved: Schema.Array(SavedChange),
		going: Schema.Array(GoingRun),
		ended: Schema.Array(EndedOnPage),
		exporting: StartedExport,
		wantedRun: Schema.NullOr(WantedRun),
		folded: Schema.Array(Schema.String),
		kept: Kept,
		stored: Kept,
		asksForKeys: Schema.Int,
		opener: Schema.String,
		landings: Schema.Record(Schema.String, Schema.Int),
		leaving: Schema.String,
		isNear: Schema.Boolean,
		who: Schema.NullOr(Who)
	});
	type AppModel = typeof AppModel.Type;

	const AppMessage = UiSchema.TaggedEnum({
		ChangedRoute: { place: Place, popped: Schema.Boolean },
		ReadRecord: { read: RecordRead },
		ReadAvailable: { resource: Schema.String, result: AvailableResult },
		WaitedForNext: {},
		...WantedFields,
		ToggledList: { list: Schema.String },
		Chose: { key: Schema.String, choice: Schema.NullOr(Choice) },
		ReadKept: { kept: Kept },
		AskedForKeys: {},
		RefusedForm: {},
		Saved: {
			turn: Schema.Int,
			change: Schema.NullOr(SavedChange),
			stays: Schema.Boolean,
			before: Schema.optional(Before),
			opens: Schema.optional(Opens)
		},
		FoundPlace: {
			route: Schema.NullOr(RouteValue),
			from: RouteValue,
			form: Schema.NullOr(Schema.Int)
		},
		PressedOpen: { toast: Schema.String },
		UndoIsOver: { turn: Schema.Int },
		OpenedRecord: { resource: Schema.String, id: Schema.String },
		Started: { turn: Schema.Int, id: Schema.String },
		Repeated: { run: GoingRun },
		Shown: {
			resource: Schema.String,
			records: Schema.Array(Named),
			side: Schema.NullOr(Side)
		},
		Unanswered: { turn: Schema.Int },
		Weighed: { turn: Schema.Int, stands: Schema.String },
		PlacedForm: { key: Schema.String },
		ReadPage: { isLost: Schema.Boolean },
		Closed: { turn: Schema.Int },
		Settled: { turn: Schema.Int },
		PressedAgain: { turn: Schema.Number },
		PressedUndo: {},
		ClosedMessage: { turn: Schema.Number },
		ReleasedForm: {},
		ReadAnswers: {},
		ChangedPerson: {},
		CameNear: {},
		CameViews: {},
		ReadWho: { who: Schema.NullOr(Who) },
		SetExport: { exporting: StartedExport },
		AskedForRun
	});

	type AppMessage = typeof AppMessage.Type;

	const withAsked = (model: AppModel, turn: number, change: Partial<Asked>): AppModel => ({
		...model,
		asked: model.asked.map((each) => (each.turn === turn ? { ...each, ...change } : each))
	});

	const shut = (model: AppModel, turn: number): AppModel =>
		turn === EDITING
			? { ...model, form: { ...model.form, closing: true } }
			: withAsked(model, turn, { open: false });

	const again = (model: AppModel, asked: Asked | undefined) =>
		!asked || asked.sends
			? model
			: withAsked(model, asked.turn, { tries: asked.tries + 1, sends: true });

	const isAsked = ({ asked }: AppModel, turn: number) =>
		asked.some((each) => each.turn === turn && each.open);

	const pressed = (model: AppModel, turn: number): AppModel => {
		if (turn === REMOVED)
			return {
				...model,
				restores: model.restores + 1,
				undos: model.undos.filter((each) => each.turn !== turn)
			};
		if (turn <= SAVED) {
			const { back, pressed } = model;
			const pressedOn = turn === SAVED ? back?.turn : SAVED - turn;
			return pressedOn === undefined
				? model
				: { ...model, pressed: { count: pressed.count + 1, turn: pressedOn } };
		}
		if (turn < EDITING) return { ...model, undone: model.undone + 1 };
		const undo = model.undos.find((each) => each.turn === turn);
		if (!undo || isAsked(model, turn))
			return again(
				model,
				model.asked.find((each) => each.turn === turn)
			);
		const kit = desks.get(undo.resource)?.pages().kit;
		const back = kit?.actionNamed(undo.action);
		if (!kit || !back) return model;
		const asked = {
			...undo,
			many: null,
			tries: kit.isPlain(back) ? 1 : 0,
			sends: true,
			open: true,
			undoes: true
		};
		const others = model.asked.filter((each) => each.turn !== turn);
		return { ...model, asked: [...others, asked] };
	};

	const plainUndo = (turn: number) => ({
		resource: '',
		action: '',
		opener: '',
		page: '',
		turn,
		row: null
	});

	const undoFor = (
		model: AppModel,
		turn: number,
		change: SavedChange | null,
		person: string
	): AppModel['undos'] => {
		if (turn < EDITING) return [plainUndo(turn)];
		const asked = model.asked.find((each) => each.turn === turn);
		const kit = asked && desks.get(asked.resource)?.pages().kit;
		const action = asked && kit?.actionNamed(asked.action);
		if (!kit || !action || !asked.row || !change || asked.undoes) return [];
		if (asked.tries === 0 && !action.undoneBy) return [];
		const back = kit.undoOf(action, asked, person);
		const row = back && applySaved(kit.resource, asked.row, [change]);
		if (!row) return [];
		const { resource, opener, page } = asked;
		return [{ resource, opener, page, turn, action: back.actionName, row }];
	};

	const withBack = (model: AppModel, change: SavedChange, before: Before): AppModel => {
		const undos = model.undos.filter(({ turn }) => turn !== SAVED);
		if (before.changed.length === 0 && !before.isUnlinked) return { ...model, undos, back: null };
		const turn = model.backs + 1;
		return {
			...model,
			undos: [...undos, plainUndo(SAVED)],
			backs: turn,
			back: { turn, change, before }
		};
	};

	const land = (
		$: Component.Update<AppModel, AppMessage, never, typeof SignedInApp.props.Type>,
		model: AppModel,
		opener: string
	) => {
		const { place, page, lists, listAt, landings } = model;
		const shown = recordIn(page);
		if (model.next || !shown || !samePage(place.route, page) || !isOver(model, page))
			return $.set({
				...model,
				landings: { ...landings, [opener]: (landings[opener] ?? 0) + 1 }
			});
		return listAt !== null && place.index === listAt + 1
			? $.set(model).run(Router.Back.make({}).pipe(Command.asNoop))
			: $.set(model).run(replaceWith(listBefore(shown.resource, lists)));
	};

	const leaveForm = (
		$: Component.Update<AppModel, AppMessage, never, typeof SignedInApp.props.Type>,
		model: AppModel
	) => {
		const { form, page, pageIsBefore, lists } = model;
		const left = $.set({ ...model, form: { ...form, goesBack: true } });
		if (isGone(model, page))
			return left.run(replaceWith(listBefore(resourceIn(page) ?? '', lists)));
		return pageIsBefore
			? left.run(HoldLinks.make({}).pipe(Command.asNoop), Router.Back.make({}).pipe(Command.asNoop))
			: left.run(replaceWith(page));
	};

	const isOver = (model: AppModel, route: RouteValue) =>
		isGone(model, route) ||
		model.saved.some(
			({ resource, id, record }) => record === null && isAt({ resource, id }, route)
		);

	const isAt = (
		{ resource, id }: { readonly resource: string; readonly id: string },
		route: RouteValue
	) => {
		const spot = readIn(route);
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
			isPageLost: stays && model.isPageLost,
			kept: stays ? model.kept : model.stored,
			opener: stays ? model.opener : PAGE_ITSELF,
			who: model.who && isAt(model.who, place.route) ? model.who : null,
			form: isNewForm
				? {
						turn: model.form.turn + 1,
						jumps: model.form.jumps + (opensForm(model.place.route) ? 1 : 0),
						held: false,
						...AT_REST
					}
				: { ...model.form, ...AT_REST },
			wanted: (stays || isGone(model, model.page)) && !isForm ? model.wanted : null,
			typed: opensForm(model.place.route) ? undefined : model.typed,
			ended: model.ended.filter(
				({ shown, page }) => shown === null || page === routes.printPath(trail.page)
			),
			asked: model.asked.map((each) =>
				each.tries > 0 || each.weighs || (stays && !isForm) ? each : { ...each, open: false }
			)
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
		const isRead = readIn(route) !== undefined;
		const results: ReadonlyArray<
			AsyncResult.AsyncResult<object | null, { readonly _tag: string }> | undefined
		> = [
			...(isNew ? [availableOf(model, resourceIn(route))] : []),
			...(isRead ? [recordAt(model, route)] : [])
		].map((read) => read?.result);
		if (results.some((result) => !result || result.waiting)) return undefined;
		const parent = recordAt(model, model.page);
		if (!isRead && recordIn(model.page) && (!parent || AsyncResult.isInitial(parent.result)))
			return undefined;
		if (results.some((result) => result && refusalIn(result))) return 'refused';
		if (!results.every((result) => result && AsyncResult.isSuccess(result))) return undefined;
		const found = foundAt(model, route);
		if (isRead && (!found || found.removed)) return 'refused';
		const alone = aloneOf(model, resourceIn(route));
		const offer = isNew
			? alone && kit.createOffer(alone)
			: found && kit.updateOffer(found.available);
		return offer && offer.reason === undefined ? 'allowed' : 'refused';
	};

	const holding = (model: AppModel): AppModel => {
		const { form, next, place } = model;
		return next === null && !form.closing && verdictOn(model, place.route) === 'allowed'
			? { ...model, form: { ...form, held: true } }
			: model;
	};

	const formKeyOf = ({ form }: AppModel, resource: string) => `form ${resource} ${form.jumps}`;
	const askedKeyOf = ({ resource, turn, undoes }: Pick<Asked, 'resource' | 'turn' | 'undoes'>) =>
		`${resource} ${turn}${undoes ? ' back' : ''}`;

	const showsForm = (model: AppModel) => {
		const { place, next, form } = model;
		return (
			opensForm(place.route) &&
			(next === null || form.lands) &&
			!form.closing &&
			!model.isPageLost &&
			(form.held || verdictOn(model, place.route) === 'allowed')
		);
	};
	const formStands = (model: AppModel) =>
		showsForm(model) &&
		model.placed.includes(formKeyOf(model, resourceIn(model.place.route) ?? ''));
	const hasUndoKey = (model: AppModel) =>
		!showsForm(model) && !model.asked.some(({ open }) => open);

	const askedIn = ({ asked }: AppModel) => asked.findLast(({ open }) => open);

	const awaitsForm = (model: AppModel) => {
		const asked = askedIn(model);
		const shown = [
			showsForm(model) ? formKeyOf(model, resourceIn(model.place.route) ?? '') : undefined,
			asked && askedKeyOf(asked)
		];
		return shown.some((key) => key !== undefined && !model.placed.includes(key));
	};

	const mayEditAt = (model: AppModel, route: RouteValue) => {
		const [spot, found] = [recordIn(route), currentAt(model, route)];
		if (!showsWhoIsHere || !spot || !entries.get(spot.resource)?.resource.tellsWhoIsHere)
			return undefined;
		const isOver =
			found && (found.removed || pagesAt(route)?.kit.isArchived(valuesOf(found.record)));
		return isOver ? undefined : spot;
	};
	const heldBy = (model: AppModel) => mayEditAt(model, model.place.route);

	const whoAt = (model: AppModel, route: RouteValue) => {
		if (!mayEditAt(model, route)) return null;
		return model.who && isAt(model.who, route) ? model.who : NOBODY;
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
		const { screen } = spotOf(page) ?? {};
		if (screen === 'calendar') return kit.calendarFor(person)?.title ?? kit.title;
		if (screen === 'import') return importTitle(kit);
		if (recordIn(page) === undefined) return kit.title;
		const found = kit.mayOpen(person, 'record') && currentAt(model, page);
		return found ? kit.titleOf(found, person) : kit.one;
	};

	const prefetched = [...desks].flatMap(([resource, { entry }]) => [
		...[undefined, ...entry.resource.lenses.map(({ lensId }) => lensId)].map(
			(lens) => routeTo(resource, 'list', { lens })._tag
		),
		...(entry.resource.calendar ? [routeTo(resource, 'calendar')._tag] : []),
		...(entry.resource.imports ? [routeTo(resource, 'import')._tag] : []),
		routeTo(resource, 'record')._tag
	]);
	const boardAhead = (person: string) => (route: RouteValue) => [
		Router.page(BoardPage, { route, person, title: navigation.dashboardTitle(person) })
	];
	const ownPageAhead = (person: string) => (route: RouteValue) => {
		const own = navigation.ownPageAt(route, person);
		return own ? [Router.page(own.view, { person: idIn(person) })] : [];
	};
	const pagesAhead = (person: string, kept: Kept) => (route: RouteValue) => {
		const [pages, spot] = [pagesAt(route), spotOf(route)];
		const blank = { saved: [], landings: 0, person };
		if (!pages || (spot?.lens && !pages.kit.mayOpen(person, 'list'))) return [];
		const id = spot?.id;
		if (spot?.screen === 'import')
			return pages.ImportPage && pages.kit.mayImport(person)
				? [Router.page(pages.ImportPage, { person })]
				: [];
		if (spot?.screen === 'calendar')
			return pages.CalendarPage && pages.kit.calendarFor(person)
				? [
						Router.page(pages.CalendarPage, {
							...blank,
							route,
							kept,
							letters: lettersIn(kept),
							busy: false
						})
					]
				: [];
		return id === undefined
			? [
					Router.page(pages.ListAhead, {
						...blank,
						route,
						kept,
						letters: lettersIn(kept),
						available: null,
						ended: [],
						exporting: false
					})
				]
			: [
					Router.page(pages.RecordPage, {
						...blank,
						id,
						lists: [],
						covered: false,
						who: null,
						waiting: []
					})
				];
	};

	const pulseFor = (
		model: AppModel,
		served: Option.Option<typeof ReadServed.success.Type>
	): typeof ReadPulse.args.Type | undefined => {
		const serves = Option.getOrUndefined(served);
		if (!serves) return undefined;
		const own = [...model.going, ...model.ended.filter(({ shown }) => shown === null)];
		const awaited = serves.runs ? own.map(({ id }) => id).toSorted() : null;
		const spot = heldBy(model);
		const here = spot && { ...spot, edits: showsForm(model) };
		if (awaited || here) return { awaited, here };
		return serves.waiting || serves.notices ? { awaited: null, desk: true } : undefined;
	};
	const deskFor = (
		model: AppModel,
		served: Option.Option<typeof ReadServed.success.Type>,
		pulse: Option.Option<typeof ReadPulse.success.Type>
	) =>
		pulseFor(model, served) &&
		Option.match(pulse, {
			onNone: () => null,
			onSome: ({ desk, team, asked }) => desk && { views: desk.views, team: team?.views, asked }
		});

	const mayUseViews = ({ place, stored }: AppModel, desk: ReturnType<typeof deskFor>) =>
		desk === undefined ||
		(desk !== null && desk.views.length + (desk.team?.length ?? 0) > 0) ||
		routes.print(place.route).includes('?') ||
		Object.keys(stored).some((key) => key.startsWith(columnsOf('')));

	return Html.component({
		name: 'App',
		props: SignedInApp.props,
		model: AppModel,
		message: AppMessage,
		queries: {
			served: { query: ReadServed, args: () => ({}) },
			pulse: {
				query: ReadPulse,
				args: ({ model, queries: { served } }) => pulseFor(model, AsyncResult.value(served))
			},
			ownWaiting: { query: ReadOwnWaiting, args: () => ({}) },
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
			const { person, url, index, folded, kept } = $.props;
			const route = navigation.parse(url);
			const model: AppModel = {
				...navigation.start({ route, index }, person),
				next: null,
				records: [],
				available: [],
				slow: false,
				isPageLost: false,
				form: { turn: 1, jumps: 0, held: false, ...AT_REST },
				wanted: null,
				placed: [],
				asked: [],
				turns: 0,
				undos: [],
				undone: 0,
				restores: 0,
				back: null,
				backs: 0,
				pressed: { count: 0, turn: 0 },
				hasViews: false,
				saved: [],
				going: [],
				ended: [],
				exporting: null,
				wantedRun: null,
				folded,
				kept,
				stored: kept,
				asksForKeys: 0,
				opener: PAGE_ITSELF,
				landings: {},
				leaving: '',
				isNear: false,
				who: null
			};
			if (route._tag === SIGN_OUT) return $.set(model).run(SignOut.make({ person }));
			const visible = navigation.visible(route, person);
			return sameRoute(visible, route) ? model : $.set(model).run(replaceWith(visible));
		},
		onPropsChange: ({ person }, before) =>
			person === before.person ? undefined : AppMessage.ChangedPerson(),
		update: {
			ChangedRoute: ($, { place, popped }) => {
				const { model } = $;
				const { person } = $.props;
				const { route } = place;
				if (route._tag === SIGN_OUT) return $.run(SignOut.make({ person }));
				if (model.form.closing && !popped && place.index > model.place.index) {
					const after = $.set({
						...model,
						wanted: AppMessage.FollowedLink({ route }),
						form: { ...model.form, goesBack: true }
					});
					return model.form.goesBack ? after : after.run(Router.Back.make({}).pipe(Command.asNoop));
				}
				if (model.form.goesBack && popped && sameRoute(route, model.place.route))
					return leaveForm($, model);
				const visible = navigation.visible(route, person);
				if (!sameRoute(visible, route)) return $.set({ ...model, place }).run(replaceWith(visible));
				if (!popped && navigation.waitsFor(route, model.place.route, person))
					return $.set({
						...model,
						next: place,
						slow: false,
						leaving: model.next ? model.leaving : pageTitle(model, person)
					});
				const arrived = holding(arrive(model, place, person));
				const { form, pageIsBefore } = model;
				const stillStepsBack = form.closing && !form.goesBack && pageIsBefore;
				if (stillStepsBack && popped && place.index === model.place.index - 1)
					return $.set(arrived).run(Router.Back.make({}).pipe(Command.asNoop));
				return samePage(arrived.page, model.page) ? arrived : $.set(arrived).viewTransition();
			},
			ReadRecord: ($, { read }) => {
				const { result } = read;
				const others = $.model.records.filter(({ resource }) => resource !== read.resource);
				const model = holding({ ...$.model, records: [...others, read] });
				if (!model.next || !isAt(read, model.next.route) || AsyncResult.isInitial(result))
					return model;
				if (opensForm(model.next.route) && result.waiting) return model;
				const found = AsyncResult.isSuccess(result) ? result.value : null;
				const behind = found && !found.removed ? model.page : null;
				const arrived = holding(arrive(model, model.next, $.props.person, behind));
				return model.slow || samePage(arrived.page, model.page)
					? arrived
					: $.set(arrived).viewTransition();
			},
			ReadAvailable: ($, read) => {
				const others = $.model.available.filter(({ resource }) => resource !== read.resource);
				return $.set(holding({ ...$.model, available: [...others, read] }));
			},
			WaitedForNext: ($) => $.set({ ...$.model, slow: true }),
			AskedForAction: ($, asks) => {
				const { resource, action, row, many, opener } = asks;
				const { closing } = $.model.form;
				const model = closing ? $.model : { ...$.model, wanted: null };
				const kit = desks.get(resource)?.pages().kit;
				const declared = kit?.actionNamed(action);
				const isWeighed = declared && weighs(declared);
				const isAtOnce =
					declared && !isWeighed && kit?.runsAtOnce(declared, { row, many }, $.props.person);
				if (closing && !isAtOnce)
					return $.set({ ...model, wanted: AppMessage.AskedForAction(asks) });
				const same = model.asked.find(
					(each) =>
						each.open &&
						each.resource === resource &&
						each.action === action &&
						each.row?.record.id === row?.record.id &&
						Equal.equals(each.many, many)
				);
				if (same) return again(model, same);
				const turn = model.turns + 1;
				const asked = {
					resource,
					action,
					row,
					many,
					opener,
					turn,
					page: routes.printPath(model.page),
					tries: isAtOnce ? 1 : 0,
					sends: true,
					open: true,
					weighs: isWeighed
				};
				return $.set({ ...model, turns: turn, asked: [...model.asked, asked] });
			},
			PressedAgain: ($, { turn }) => pressed($.model, turn),
			PressedUndo: ($) => {
				const last = $.model.undos.findLast(({ turn }) => !isAsked($.model, turn));
				return last ? pressed($.model, last.turn) : $.model;
			},
			ClosedMessage: ($, { turn }) =>
				$.set({
					...$.model,
					undos: $.model.undos.filter((undo) => undo.turn !== turn),
					asked: $.model.asked.filter((each) => each.sends || each.turn !== turn)
				}),
			OpenedForm: ($, opened) => {
				const { route, opener, typed } = opened;
				return $.model.form.closing
					? $.set({ ...$.model, wanted: AppMessage.OpenedForm(opened) })
					: $.set({ ...$.model, wanted: null, opener, typed }).run(
							Router.push(routes, route).pipe(Command.asNoop)
						);
			},
			FollowedLink: ($, { route }) =>
				$.set({ ...$.model, wanted: null }).run(
					isOver($.model, $.model.page)
						? replaceWith(route)
						: Router.push(routes, route).pipe(Command.asNoop)
				),
			ToggledList: ($, { list }) => {
				const { folded, place } = $.model;
				const lists = folded.includes(list)
					? folded.filter((each) => each !== list)
					: [...folded, list];
				return $.set(withReads({ ...$.model, folded: lists }, place.route, $.props.person)).run(
					KeepFolded.make({ lists }).pipe(Command.asNoop)
				);
			},
			Chose: ($, { key, choice }) =>
				$.evolve({
					kept: (kept) => keptAfter(kept, key, choice),
					stored: (stored) => keptAfter(stored, key, choice)
				}).run(Keep.make({ person: $.props.person, key, choice }).pipe(Command.asNoop)),
			ReadKept: ($, { kept }) => $.evolve({ stored: (stored) => keptWith(stored, kept) }),
			AskedForKeys: ($) => $.evolve({ asksForKeys: (count) => count + 1 }),
			RefusedForm: ($) => $.run(replaceWith($.model.page)),
			Saved: ($, { turn, change, stays, before, opens }) => {
				const saved = {
					...$.model,
					saved: [...$.model.saved, ...(change ? [change] : [])],
					undos: [
						...$.model.undos.filter((undo) => undo.turn !== turn),
						...undoFor($.model, turn, change, $.props.person)
					]
				};
				const model = before && change ? withBack(saved, change, before) : saved;
				const waits = opens && turn === EDITING && showsForm(model);
				const after = $.set(stays || waits ? model : shut(model, turn));
				const from = model.page;
				const form = waits ? model.form.turn : null;
				const next = opens
					? after.run(
							FindPlace.make({ opens, person: $.props.person, holds: form !== null }).pipe(
								Command.map((route) => AppMessage.FoundPlace({ route, from, form }))
							)
						)
					: after;
				return turn === MOVING ? next : next.run(RefreshWaiting.make().pipe(Command.asNoop));
			},
			FoundPlace: ($, { route, from, form }) => {
				const { model } = $;
				const stillWaits = form === model.form.turn && showsForm(model);
				if (form !== null && !stillWaits) return model;
				if (stillWaits)
					return route && !sameRoute(route, model.page)
						? $.set({ ...model, form: { ...model.form, lands: true } }).run(replaceWith(route))
						: shut(model, EDITING);
				const { resource = '' } = recordIn(from) ?? {};
				const isHere =
					samePage(from, model.page) ||
					(isOver(model, from) && samePage(listBefore(resource, model.lists), model.page));
				return route && isHere && !model.next
					? { ...model, wanted: AppMessage.FollowedLink({ route }) }
					: model;
			},
			PressedOpen: ($, { toast }) => {
				const [resource = '', ...id] = toast.split(' ');
				const route = routeTo(resource, 'record', { id: id.join(' ') });
				return { ...$.model, wanted: AppMessage.FollowedLink({ route }) };
			},
			UndoIsOver: ($, { turn }) =>
				$.model.back?.turn === turn
					? { ...$.model, undos: $.model.undos.filter((undo) => undo.turn !== SAVED) }
					: $.model,
			OpenedRecord: ($, { resource, id }) =>
				$.run(Router.push(routes, routeTo(resource, 'record', { id })).pipe(Command.asNoop)),
			Started: ($, { turn, id }) => {
				const going = $.model.asked.flatMap(
					({ turn: each, resource, action, opener, page, many }) => {
						if (each !== turn) return [];
						const { count, chosen } = many ?? { count: null, chosen: { ids: [] } };
						const ids = 'ids' in chosen ? chosen.ids : null;
						return [{ id, resource, action, opener, page, count, ids }];
					}
				);
				return shut({ ...$.model, going: [...$.model.going, ...going] }, turn);
			},
			Repeated: ($, { run }) => $.evolve({ going: (going) => [...going, run] }),
			Shown: ($, { resource, records, side }) => {
				const { page, lists, turns, ended } = $.model;
				const { screen } = spotOf(page) ?? {};
				const isHere = resourceIn(page) === resource && screen === 'list';
				const before = isHere ? page : listBefore(resource, lists);
				const seen = sideOf(before.search);
				const plain = navigation.listOf(resource);
				const route =
					!side || !seen || seen === side
						? before
						: { ...plain, search: { ...plain.search, ...searchOf(side) } };
				const shown = {
					id: `shown ${turns}`,
					resource,
					opener: PAGE_ITSELF,
					page: routes.printPath(route),
					ids: null,
					again: records,
					shown: sideOf(route.search) ?? ('any' as const)
				};
				const next = $.set({ ...$.model, turns: turns + 1, ended: [...ended, shown] });
				return route === page ? next : next.run(Router.push(routes, route).pipe(Command.asNoop));
			},
			Unanswered: ($, { turn }) => withAsked($.model, turn, { sends: false }),
			Weighed: ($, { turn, stands }) =>
				withAsked($.model, turn, {
					weighs: stands === 'weighs',
					...(stands === 'free' && { tries: 1 })
				}),
			PlacedForm: ($, { key }) => $.evolve({ placed: (placed) => [...placed, key] }),
			ReadPage: ($, { isLost }) => $.evolve({ isPageLost: () => isLost && !formStands($.model) }),
			Closed: ($, { turn }) => shut($.model, turn),
			CameNear: ($) => $.evolve({ isNear: () => true }),
			CameViews: ($) => $.evolve({ hasViews: () => true }),
			ReadWho: ($, { who }) => $.evolve({ who: () => who }),
			SetExport: ($, { exporting }) => $.evolve({ exporting: () => exporting }),
			AskedForRun: ($, { id, file }) =>
				$.evolve({ wantedRun: (before) => ({ id, file, turn: (before?.turn ?? 0) + 1 }) }),
			ChangedPerson: ($) => {
				const { model } = $;
				const { person } = $.props;
				const { route } = model.place;
				const visible = navigation.visible(route, person);
				const page = navigation.pageNow(model, person);
				const refreshed = $.set(
					samePage(page, model.page) ? model : withReads({ ...model, page }, route, person)
				).run(RefreshAll.make().pipe(Command.asNoop));
				return sameRoute(visible, route) ? refreshed : refreshed.run(replaceWith(visible));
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
					return [{ ...run, parts: undefined, again, shown: null }];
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
					),
					RefreshWaiting.make().pipe(Command.asNoop)
				);
			},
			ReleasedForm: ($) => {
				const { closing, goesBack } = $.model.form;
				return closing && !goesBack ? leaveForm($, $.model) : $.model;
			},
			Settled: ($, { turn }) => {
				const settled = $.model.asked.find((each) => each.turn === turn);
				const model = { ...$.model, asked: $.model.asked.filter((each) => each !== settled) };
				return settled && settled.page !== routes.printPath(model.page)
					? $.set(model)
					: land($, model, settled?.opener ?? model.opener);
			}
		},
		subscriptions: ({ model, props: { person }, queries }) => {
			const served = AsyncResult.value(queries.served);
			const desk = deskFor(model, served, AsyncResult.value(queries.pulse));
			const { place, page, next, slow, form, wanted } = model;
			const verdict = !next && !form.held && !form.closing && verdictOn(model, place.route);
			const found = foundAt(model, place.route);
			const spot = recordIn(place.route);
			const held = heldBy(model);
			const ahead = formAheadOf(model);
			const isAnswered = foundAt(model, page) ?? aloneOf(model, resourceIn(page));
			const hasRecord = recordIn(page) !== undefined;
			return [
				Router.subscription(routes, (next ?? place).route, (route, { action, index }) =>
					AppMessage.ChangedRoute({ place: { route, index }, popped: action === 'pop' })
				),
				Router.prefetch(
					routes,
					Object.fromEntries([
						...prefetched.map((tag) => [tag, pagesAhead(person, model.stored)] as const),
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
				held &&
					Subscription.make('who', [], () =>
						Stream.unwrap(Effect.map(Presence, ({ who }) => who)).pipe(
							Stream.map((who) => AppMessage.ReadWho({ who }))
						)
					),
				held &&
					showsForm(model) &&
					Subscription.make('edits', `${held.resource} ${held.id}`, () =>
						Stream.unwrap(Effect.map(Presence, ({ hold }) => hold(held)))
					),
				spot &&
					found &&
					showsForm(model) &&
					Subscription.make(
						'others',
						`${spot.resource} ${spot.id}`,
						() => pagesAt(place.route)?.kit.followOthers(spot.id) ?? Stream.never
					),
				ahead &&
					Subscription.make('ahead', ahead.kit.resource.resourceName, () =>
						Stream.drain(Stream.fromEffect(Effect.promise(() => ahead.kit.preload(ahead.action))))
					),
				isAnswered &&
					!awaitsForm(model) &&
					Subscription.make('near', resourceIn(page) ?? '', () =>
						Stream.fromEffect(
							Effect.promise(async () => pagesAt(page)?.comeNear({ hasRecord })).pipe(
								Effect.as(AppMessage.CameNear())
							)
						)
					),
				(page.search[SAVED_VIEW] ||
					OF_VIEWS.some((key) => model.stored[key]) ||
					(isAnswered && mayUseViews(model, desk))) &&
					Option.exists(served, ({ pins }) => pins) &&
					Subscription.make('views', [], () =>
						Stream.fromEffect(Effect.as(Effect.promise(loadViews), AppMessage.CameViews()))
					),
				verdict === 'refused' &&
					Subscription.make('refused', form.turn, () => Stream.succeed(AppMessage.RefusedForm())),
				wanted && !form.closing && Subscription.make('wanted', [], () => Stream.succeed(wanted)),
				model.undos.length > 0 &&
					hasUndoKey(model) &&
					HtmlSubscription.shortcuts([
						{ key: 'z', mod: true, shift: false, message: AppMessage.PressedUndo() }
					]),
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
			const { place, page, next, slow, lists, behind, form, placed, landings, leaving, stored } =
				model;
			const spot = spotOf(page);
			const pages = pagesAt(page);
			const editing = showsForm(model);
			const found = currentAt(model, place.route);
			const docks = spot?.screen === 'record';
			const imports = spot?.screen === 'import';
			const here = next ? leaving : pageTitle(model, person);
			const lang = docks ? pages?.kit.langOf(here) : undefined;
			const kitOf = (resource = '') => desks.get(resource)?.pages().kit;
			const paged = (kit: Kit | undefined, action: AnyAction | undefined) =>
				action && kit?.shapeOf(action) === 'page' ? action : undefined;
			const formKit = kitOf(resourceIn(place.route));
			const isNew = spotOf(place.route)?.screen === 'new';
			const formAction = isNew ? formKit?.create : formKit?.update;
			const formPage = editing ? paged(formKit, formAction) : undefined;
			const asked = askedIn(model);
			const askedKit = kitOf(asked?.resource);
			const actionPage = paged(askedKit, askedKit?.actionNamed(asked?.action ?? ''));
			const { name, detail, links = [] } = account(person);
			const listed = listsOn(page, person);
			const isDocked = (resource: string) => docks && resource === spot.resource;
			const isBeside = (name: string) =>
				isDocked(name) ||
				(docks &&
					listed.some(({ resource }) => resource.between && resource.resourceName === name));

			const askedHere =
				asked && isDocked(asked.resource) ? pages?.kit.actionNamed(asked.action) : undefined;
			const edited = resourceIn(place.route) ?? '';
			const isFormPlaced = formStands(model);
			const isAskedPlaced = asked !== undefined && placed.includes(askedKeyOf(asked));

			const target = (next ?? place).route;
			const alone = aloneIn(model, person);
			const currentOf = (resource: string, { entry, pages }: Desk) => {
				const shown = [target, page].map(readIn).find((spot) => spot?.resource === resource);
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

			const surfaceOf = (
				key: string,
				resource: string,
				turn: number,
				props: Omit<Component.Props<ReturnType<Pages['formFor']>>, 'docks' | 'person'>
			) => {
				const pages = desks.get(resource)?.pages();
				if (!pages) return undefined;
				const { create, update, actionNamed } = pages.kit;
				const Form =
					turn === EDITING
						? pages.formFor(create, update)
						: pages.formFor(actionNamed(props.action ?? ''));
				return Form(h, {
					key,
					props: { ...props, docks: isBeside(resource), person },
					onEmit: {
						Placed: () => AppMessage.PlacedForm({ key }),
						Typed: () => undefined,
						Saved: (saved) => AppMessage.Saved({ ...saved, turn }),
						Started: ({ id }) => AppMessage.Started({ turn, id }),
						Unanswered: () => AppMessage.Unanswered({ turn }),
						Told: ({ news: { saved } }) => saved && AppMessage.Saved({ ...saved, turn }),
						Weighed: ({ stands }) => AppMessage.Weighed({ turn, stands }),
						Closed: () => AppMessage.Closed({ turn }),
						Released: () => (turn === EDITING ? AppMessage.ReleasedForm() : undefined),
						Settled: () => AppMessage.Settled({ turn })
					},
					fallback: ({ _tag }) => formFallback(h, props.open && _tag === 'Failure')
				});
			};
			const live = found && plainRow(found);
			const staysReady = (resource: string) =>
				model.isNear || editing || placed.includes(formKeyOf(model, resource));
			const editOf = (resource: string) => {
				const isHere = resourceIn(place.route) === resource;
				const parent = isHere ? navigation.parentOf(place.route, person) : undefined;
				return surfaceOf(formKeyOf(model, resource), resource, EDITING, {
					open: isHere && editing,
					turn: form.turn,
					tries: 0,
					action: (isHere && formAction?.actionName) || null,
					row: isHere && !isNew ? live : null,
					copied: isHere && isNew && live ? live : undefined,
					many: null,
					who: isHere ? whoAt(model, place.route) : null,
					given: parent
						? { [parent.through]: { id: parent.id, label: pageTitle(model, person) } }
						: {},
					typed: model.typed
				});
			};
			const askedOf = (each: Asked) => {
				const { resource, open, turn, tries, action, row, many, undoes } = each;
				const isLive = resource === resourceIn(place.route) && live?.record.id === row?.record.id;
				return surfaceOf(askedKeyOf(each), resource, turn, {
					open,
					turn,
					tries,
					action,
					many,
					who: null,
					row: isLive ? live : row,
					undoes,
					given: {}
				});
			};

			const readyOf = (resource: string) =>
				surfaceOf(askedKeyOf({ resource, turn: model.turns + 1 }), resource, model.turns + 1, {
					open: false,
					turn: 0,
					tries: 0,
					action: null,
					row: null,
					many: null,
					who: null,
					given: {}
				});

			const shownPage = currentAt(model, page);
			const listSide = (route: RouteValue) => {
				const kit = pagesAt(route)?.kit;
				return kit && hasSides(kit, person, route.search) ? sideOf(route.search) : undefined;
			};
			const pageSide =
				docks && pages && shownPage && !shownPage.removed && pages.kit.isArchived(shownPage.record)
					? 'archived'
					: docks
						? 'active'
						: listSide(page);
			const listCrumbs = (): Component.Props<typeof Shell>['parents'] => {
				if (!pages || !spot) return [];
				const isArchived = pageSide === 'archived';
				const isBelow = docks || imports;
				const list = isBelow ? listBefore(spot.resource, lists) : page;
				const { kit } = pagesAt(list) ?? pages;
				const crumb = ({ title, mayOpen }: Pick<Kit, 'title' | 'mayOpen'>, route: RouteValue) => ({
					label: title,
					href: mayOpen(person, 'list') ? routes.print(route) : null
				});
				const whole = entries.get(spot.resource);
				const above =
					!isBelow && spot.lens && whole
						? [{ ...crumb(whole, navigation.listOf(spot.resource)), far: isArchived }]
						: [];
				if (!isBelow && !isArchived) return above;
				const plain = parseRoute(routes, kit.listHref);
				const archive = { ...plain, search: { ...plain.search, [ARCHIVED]: [true] } };
				const hasArchive = listSide(archive) === 'archived';
				const listOn = (side: Side, otherwise: RouteValue) =>
					isBelow && (listSide(list) ?? side) === side ? list : otherwise;
				const isFar = docks && isArchived && hasArchive;
				return [
					...above,
					{
						...crumb(kit, isArchived && hasArchive ? plain : listOn('active', plain)),
						far: isFar
					},
					...(isFar ? [crumb({ ...kit, title: 'Archived' }, listOn('archived', archive))] : [])
				];
			};
			const isActing = next !== null || editing || asked !== undefined;
			const offersHere = () => {
				const resource = resourceIn(page);
				if (isActing || !resource || spot?.lens) return null;
				if (spot?.screen === 'record')
					return live && !found?.removed
						? { resource, row: live, available: live.available }
						: null;
				const available = aloneOf(model, resource);
				return available && { resource, row: null, available };
			};
			const surfaced = [
				...new Set([
					resourceIn(place.route),
					resourceIn(page),
					behind,
					...listed.map(({ resource }) => resource.resourceName)
				])
			].flatMap((resource) => resource ?? []);

			const toolOfRuns = () => {
				const { pulse } = h.queries;
				const { going, ended, asked, exporting } = model;
				const runs = Option.getOrNull(AsyncResult.value(pulse))?.runs ?? null;
				const isAsked = asked.some(({ many }) => many);
				if (!runs?.length && !going.length && !isAsked && !exporting) return false;
				return RunsTool(h, {
					key: 'runs',
					props: {
						runs,
						at: readAt(pulse),
						person,
						page: routes.printPath(page),
						stored,
						going,
						ended,
						exporting,
						busy: editing || asked.some(({ open }) => open),
						wanted: model.wantedRun
					},
					onEmit: (event) => event,
					fallback: () => h.el('template')
				});
			};

			const { served, pulse, ownWaiting } = h.queries;
			const bellNow = () => {
				if (!Option.exists(AsyncResult.value(served), ({ notices }) => notices)) return null;
				const answer = Option.getOrUndefined(AsyncResult.value(pulse));
				return { unread: answer?.notices?.unread ?? 0, asked: answer?.asked ?? 0 };
			};

			const views = model.hasViews ? lateViews() : undefined;
			const asks = pulseFor(model, AsyncResult.value(served));
			const numbers = [
				...(Option.getOrUndefined(AsyncResult.value(pulse))?.waiting ?? []),
				...(Option.getOrUndefined(AsyncResult.value(ownWaiting))?.waiting ?? [])
			];
			const menuLinks = withWaiting(menu(page, person), numbers);
			const shell = () =>
				Shell(h, {
					props: {
						menu: {
							title,
							logo,
							home: navigation.homeHref(person),
							links:
								views?.linksWith(entries, routes, menuLinks, { page, person, stored }) ?? menuLinks,
							person,
							stored,
							keepsViews: Option.exists(AsyncResult.value(served), ({ pins }) => pins),
							asks,
							account: {
								name,
								detail,
								initials: initialsOf(name),
								signOut,
								links: linksOf({ links })
							},
							bell: bellNow(),
							footer
						},
						root: 'Admin',
						parents: [
							...listCrumbs(),
							...(formPage ? [{ label: here, href: routes.print(page), lang }] : [])
						],
						page: formPage
							? isNew
								? 'New'
								: formPage.title
							: imports
								? 'Import'
								: !docks && pageSide === 'archived'
									? 'Archived'
									: here,
						lang: formPage ? undefined : lang,
						slow,
						covered:
							(isFormPlaced && formPage !== undefined) ||
							(isAskedPlaced && actionPage !== undefined),
						sidebar
					},
					onEmit: (event) => event,
					slots: {
						tools: [
							toolOfRuns(),
							SearchBox(h, {
								key: 'search',
								props: {
									person,
									here: offersHere(),
									letters: lettersIn(model.stored),
									views: viewsOf(model.stored),
									asks: model.asksForKeys
								},
								onEmit: {
									Toggled: ({ letters }) =>
										AppMessage.Chose({ key: LETTERS, choice: letters ? 1 : 0 }),
									Asked: ({ resource, action }) =>
										AppMessage.AskedForAction({
											resource,
											action,
											row: spot?.screen === 'record' ? live : null,
											many: null,
											opener: PAGE_ITSELF
										})
								}
							})
						],
						content: [
							content(h, {
								page,
								person,
								archived: live != null && pages?.kit.isArchived(valuesOf(live.record)) === true,
								saved: model.saved,
								landings,
								folded: model.folded,
								kept: model.kept,
								views: views && viewsOf(stored),
								listed,
								waiting: model.asked.filter(
									({ open, tries, sends, weighs }) => open && (weighs || tries > 0) && sends
								),
								busy: editing || asked !== undefined,
								letters: lettersIn(model.stored),
								exporting: model.exporting?.runs === true,
								numbers,
								who: editing && whoAt(model, page) ? NOBODY : whoAt(model, page),
								covered:
									(isFormPlaced && isBeside(edited)) ||
									(isAskedPlaced &&
										askedHere !== undefined &&
										pages?.kit.shapeOf(askedHere) !== 'dialog'),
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
						panel: [
							...surfaced.filter(staysReady).map(editOf),
							...(model.isNear ? surfaced.map(readyOf) : []),
							...model.asked.map(askedOf)
						]
					}
				});
			return ToastProvider(h, {
				onEmit: { Dismissed: ({ id }) => AppMessage.ClosedMessage({ turn: Number(id) }) },
				view: (toaster) =>
					h.div
						.class('contents')
						.onMount(OtherTabs({ person }).pipe(Mount.map((kept) => AppMessage.ReadKept({ kept }))))
						.children(
							h.div.class('sr-only').attrs({ 'aria-live': 'polite', lang }).children(here),
							CellsKept(h, {
								key: 'cells',
								props: { person, path: routes.printPath(page), undone: model.undone },
								onEmit: {
									Saved: ({ change, undoable, before }) =>
										AppMessage.Saved({
											turn: undoable ? MOVED : EDITING,
											change,
											stays: true,
											before
										}),
									Moving: ({ is }) =>
										is
											? AppMessage.Saved({ turn: MOVING, change: null, stays: true })
											: AppMessage.ClosedMessage({ turn: MOVING })
								},
								view: () => Downloads(h, { view: shell })
							}),
							views?.ViewsKept(h, {
								key: 'views',
								props: {
									person,
									stored,
									asks: page.search[SAVED_VIEW] !== undefined,
									told: deskFor(
										model,
										AsyncResult.value(h.queries.served),
										AsyncResult.value(h.queries.pulse)
									),
									restores: model.restores
								},
								onEmit: (event) =>
									event._tag === 'Chose'
										? event
										: AppMessage.Saved({ turn: REMOVED, change: null, stays: true })
							}),
							model.backs > 0 &&
								Undoes(h, {
									key: 'undoes',
									props: {
										person,
										back: model.back,
										pressed: model.pressed,
										page: recordIn(page) ?? null
									},
									onEmit: {
										Saved: ({ change }) => AppMessage.Saved({ turn: EDITING, change, stays: true }),
										Over: ({ turn }) => AppMessage.UndoIsOver({ turn }),
										Opened: (opened) => AppMessage.OpenedRecord(opened)
									},
									fallback: () => h.el('template')
								}),
							[...desks].map(([resource, desk]) => read.has(resource) && currentOf(resource, desk)),
							Previews(h, { props: { person, saved: model.saved } }),
							Toaster(h, toaster, hasUndoKey(model), (id) =>
								id.includes(' ')
									? AppMessage.PressedOpen({ toast: id })
									: AppMessage.PressedAgain({ turn: Number(id) })
							)
						)
			});
		}
	});
};
