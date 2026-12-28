import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import {
	Command,
	Component,
	Head,
	Mount,
	Router,
	Subscription,
	UiSchema,
	type View as Views
} from 'effect/ui';
import { Html, HtmlCommand, HtmlSubscription } from 'effect/ui/html';
import {
	Button,
	CalendarRangeIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	CircleAlertIcon,
	cn,
	Drawer,
	DrawerContent,
	DrawerHandle,
	colorOf,
	entryId,
	EntryRef,
	failedToast,
	gridRef,
	Icon,
	instantOf,
	daysAfter,
	linesIn,
	mondaysIn,
	MonthGrid,
	monthOn,
	periodText,
	Popover,
	PopoverContent,
	Select,
	spokenDayOn,
	spotAfter,
	stepFrom,
	Tabs,
	TabsList,
	TabsTrigger,
	TimeGrid,
	ToastProvider,
	wallAt,
	WatchSize,
	XIcon,
	type Moved
} from '#repo/components/internal';
import type { AnyAction, AnyResource, Calendar } from '#repo/core/internal';
import { ReadChoices } from '#repo/fields/internal';
import { CellsMessage, TypedCells, type Cells } from '../cells/cells.ts';
import { FocusIfLost, nextFrame } from '../focus.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import { weeksOf } from '../resource/week.ts';
import { calendarCardOf } from './calendar-card.ts';
import {
	calendarEntriesOf,
	drawnFor,
	mondaysOf,
	narrowedTo,
	roomKey,
	titleFor,
	weekAt,
	type Offered,
	type Weeks
} from './calendar-entries.ts';
import { roomsFound, type OfferedRoom } from './calendar-rooms.ts';
import { calendarMovesOf } from './calendar-moves.ts';
import { CalendarNote, Drawn } from './calendar-note.ts';
import { calendarSide, SIDE } from './calendar-side.ts';
import {
	choiceOf,
	EVERY,
	isKept,
	isTicked,
	isWritten,
	keptKey,
	NONE,
	addressFor,
	stateIn,
	tickedAfter,
	type CalendarState
} from './calendar-state.ts';
import { capital, PageEvents, type Kit } from './kit.ts';
import { HEADING, message, noticeOn } from './parts.ts';
import { Kept } from './person-store.ts';
import { RouteValue, type AnyRoutes } from './routes.ts';
import { SavedChange } from './saved.ts';

const [PHONE, WIDE] = [672, 960];
const POPUP = 'calendar-month-and-rooms';
const NO_CHOICES: Offered = { entries: [], complete: false };
const VIEWS = [
	{ value: 'day', label: 'Day' },
	{ value: 'week', label: 'Week' },
	{ value: 'month', label: 'Month' }
] as const;

const View = Schema.Literals(['day', 'week', 'month']);
const Block = Schema.Struct({ id: Schema.String, place: Schema.String });

const CalendarProps = Schema.Struct({
	route: RouteValue,
	saved: Schema.Array(SavedChange),
	landings: Schema.Int,
	person: Schema.String,
	kept: Kept,
	letters: Schema.Boolean,
	busy: Schema.Boolean
});
type CalendarProps = typeof CalendarProps.Type;

const Named = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	note: Schema.optionalKey(Schema.String)
});

const CalendarModel = Schema.Struct({
	now: Schema.Number,
	width: Schema.Number,
	height: Schema.Number,
	month: Schema.NullOr(Schema.Struct({ of: Schema.String, month: Schema.String })),
	focused: Schema.NullOr(Schema.String),
	opened: Schema.NullOr(Block),
	last: Schema.NullOr(Schema.String),
	aside: Schema.Boolean,
	text: Schema.String,
	word: Schema.String,
	named: Schema.Array(Named),
	refusedAt: Schema.Number
});
type CalendarModel = typeof CalendarModel.Type;

const CalendarMessage = UiSchema.TaggedEnum({
	Measured: { width: Schema.Number },
	MeasuredMonth: { height: Schema.Number },
	PassedMinute: { now: Schema.Number },
	WroteAddress: {},
	KeptState: {},
	Stepped: { by: Schema.Int },
	PickedToday: {},
	PickedView: { view: View },
	PickedDay: { day: Schema.String },
	OpenedDay: { day: Schema.String },
	BrowsedMonth: { month: Schema.String },
	ToggledRoom: { id: Schema.String },
	ToggledEvery: { ticked: Schema.Boolean },
	TypedRoom: { text: Schema.String },
	PausedTyping: { text: Schema.String },
	ToggledAside: { open: Schema.Boolean },
	WentToMonth: {},
	LeftAside: {},
	OpenedEntry: Block.fields,
	FocusedEntry: Block.fields,
	PressedArrow: { key: Schema.String },
	ClosedCard: { id: Schema.String },
	LostEntry: {},
	WasRefused: { at: Schema.Number },
	PickedAction: { action: Schema.String },
	Moved: {
		id: Schema.String,
		from: Schema.Number,
		to: Schema.Number,
		column: Schema.String
	},
	CameBack: { turn: Schema.Int },
	ClosedNote: { turn: Schema.Int },
	PressedAgain: { turn: Schema.Int },
	Landed: {}
});
type CalendarMessage = typeof CalendarMessage.Type;

const FocusSmallMonth = Command.make('FocusSmallMonth', {}, () =>
	Effect.map(nextFrame, () => {
		document
			.querySelector<HTMLElement>(`#${SIDE} [data-slot=calendar] [role=grid] [tabindex="0"]`)
			?.focus();
		return Component.noop;
	})
);

const EscapeIn = Mount.makeStream('EscapeIn', {}, (node: Element) =>
	Stream.fromEventListener<KeyboardEvent>(node, 'keydown').pipe(
		Stream.filter(({ key }) => key === 'Escape')
	)
);

const zoneOn = (at: number) => {
	const named = (timeZoneName: 'shortOffset' | 'long') =>
		new Intl.DateTimeFormat('en', { timeZoneName })
			.formatToParts(at)
			.find(({ type }) => type === 'timeZoneName')?.value ?? '';
	const own = new Intl.DateTimeFormat();
	const { timeZone } = own.resolvedOptions();
	return { short: named('shortOffset'), long: `${named('long')}, ${timeZone}` };
};

export const calendarPageOf = (kit: Kit, calendar: Calendar, routes: AnyRoutes) => {
	const { resource, noun } = kit;
	const { resourceName } = resource;
	const { beside } = calendar;
	const { ReadWeek, layer } = weeksOf<AnyResource>(kit.whole);
	const entries = calendarEntriesOf(kit, calendar);
	const rooms = entries.noun;
	const moves = calendarMovesOf(kit, calendar, entries);
	const Card = calendarCardOf(kit, calendar, entries);
	const Heading = Html.ref(`${resourceName}CalendarHeading`, 'h1');
	const key = keptKey(resourceName);
	const asideTitle = beside === undefined ? 'Month' : `Month and ${rooms.other}`;

	const RereadWeeks = Command.make('RereadWeeks', {}, () =>
		Effect.as(ReadWeek.invalidate(), Component.noop)
	);

	const isOpen = ({ person }: CalendarProps) => kit.calendarFor(person) !== undefined;

	const seenIn = ({ route, kept }: CalendarProps, { now, width }: CalendarModel) => {
		const state = stateIn(route.search, calendar, kept[key], wallAt(now).day);
		const phone = width < PHONE;
		const view = phone && state.view === 'week' ? 'day' : state.view;
		return { state, phone, view, mondays: mondaysOf(view, state.day) };
	};

	const offeredIn = (result: AsyncResult.AsyncResult<Offered, unknown>) =>
		Option.getOrElse(AsyncResult.value(result), () => NO_CHOICES);

	const choicesOf = (search: string) =>
		beside === undefined
			? undefined
			: { resource: resourceName, form: 'calendar', field: beside, search, follows: {} };

	interface Queries {
		readonly offered: AsyncResult.AsyncResult<Offered, unknown>;
		readonly weeks: Weeks;
	}
	interface Reads {
		readonly cells: Cells | undefined;
	}

	const pickedIn = ({ only, ids }: CalendarState['ticks'], named: readonly OfferedRoom[]) =>
		only ? ids.map((id) => named.find((each) => each.id === id) ?? { id, label: '' }) : [];

	const askedIn = (props: CalendarProps, model: CalendarModel, queries: Queries) => {
		const { state, mondays } = seenIn(props, model);
		const read = entries.readIn(mondays, {
			weeks: queries.weeks,
			narrowed: queries.weeks,
			beside: null,
			isWhole: false,
			saved: [],
			refusedAt: model.refusedAt
		});
		if (read.cut.size === 0) return { mondays: [], beside: null };
		const offered = offeredIn(queries.offered);
		const known = entries.roomsAmong(offered, read.rows, pickedIn(state.ticks, model.named));
		const choices = [...offered.entries, ...model.named];
		return { mondays: [...read.cut], beside: narrowedTo(state.ticks, choices, known) };
	};

	const shownIn = (
		props: CalendarProps,
		model: CalendarModel,
		queries: Queries & { readonly narrowed: Weeks },
		{ cells }: Partial<Reads> = {}
	) => {
		const seen = seenIn(props, model);
		const { state, phone, view, mondays } = seen;
		const { ticks, day } = state;
		const offered = offeredIn(queries.offered);
		const {
			rows: stored,
			cut,
			isRead
		} = entries.readIn(mondays, {
			weeks: queries.weeks,
			narrowed: queries.narrowed,
			beside: askedIn(props, model, queries).beside,
			isWhole: ticks.only,
			saved: props.saved,
			refusedAt: model.refusedAt
		});
		const rows = moves.withMoves(stored, cells);
		const isReady =
			beside === undefined || !isOpen(props) || !AsyncResult.isInitial(queries.offered);
		const all = isReady ? entries.roomsAmong(offered, rows, pickedIn(ticks, model.named)) : [];
		const byId = new Map(all.map((room) => [room.id, room]));
		const drawnRows = isReady
			? [...rows.values()].filter(
					(row) => beside === undefined || isTicked(ticks, entries.roomIn(row))
				)
			: [];
		const ticked = all.filter(({ id }) => isTicked(ticks, id));
		const weeks = mondaysIn(day).length;
		const drawn = drawnFor(
			{ view, day },
			{
				rooms: ticked,
				entries: drawnRows.map((row) => {
					const room = entries.roomIn(row);
					return {
						...entries.entryOf(row, props.person, byId.get(room)),
						moves: moves.movesOf(row, props.person),
						room
					};
				}),
				cut,
				lines: linesIn(model.height, weeks, phone),
				takesNone: kit.update !== undefined && takesNone(kit.update)
			}
		);
		return {
			...seen,
			offered,
			stored,
			rows,
			cut,
			isRead: isRead && isReady,
			all,
			byId,
			ticked,
			drawn
		};
	};

	const resultsIn = (weeks: Weeks, mondays: readonly string[]) =>
		mondays.flatMap((monday) =>
			Option.toArray(Option.map(weeks.get(weekAt(monday)), ({ result }) => result))
		);

	const pathOf = ({ route }: CalendarProps) => routes.printPath(route);

	const takesNone = (action: AnyAction) =>
		beside !== undefined && kit.inputs(action)[beside]?.optional === true;

	const routeAt = (props: CalendarProps, state: CalendarState): RouteValue => ({
		...props.route,
		search: addressFor(state, calendar)
	});

	return Html.component({
		name: `${resourceName}Calendar`,
		props: CalendarProps,
		model: CalendarModel,
		message: CalendarMessage,
		events: PageEvents,
		reads: { cells: { provider: TypedCells, optional: true } },
		restore: (model) => ({ ...model, opened: null, aside: false }),
		queries: {
			offered: {
				query: ReadChoices,
				args: ({ props }) => (isOpen(props) ? choicesOf('') : undefined)
			},
			found: {
				query: ReadChoices,
				args: ({ props, model: { word }, queries }) =>
					isOpen(props) && word !== '' && !offeredIn(queries.offered).complete
						? choicesOf(word)
						: undefined
			},
			weeks: {
				queryMany: ReadWeek,
				args: ({ props, model }) => {
					if (!isOpen(props)) return [];
					const { mondays } = seenIn(props, model);
					const [first = '', last = ''] = [mondays[0], mondays.at(-1)];
					return [...mondays, daysAfter(last, 7), daysAfter(first, -7)].map((monday) =>
						weekAt(monday)
					);
				}
			},
			narrowed: {
				queryMany: ReadWeek,
				args: ({ props, model, queries }) => {
					const { mondays, beside } = askedIn(props, model, queries);
					return beside === null ? [] : mondays.map((monday) => weekAt(monday, beside));
				}
			}
		}
	})
		.make({
			init: () => {
				const { innerWidth = 1440, innerHeight = 900 } = globalThis;
				return {
					now: Date.now(),
					width: innerWidth < 768 ? innerWidth : innerWidth - 302,
					height: innerHeight - 229,
					month: null,
					focused: null,
					opened: null,
					last: null,
					aside: false,
					text: '',
					word: '',
					named: [],
					refusedAt: 0
				};
			},
			onPropsChange: ({ landings }, previous) =>
				landings === previous.landings ? undefined : CalendarMessage.Landed(),
			update: ($, asked) => {
				const { props, model } = $;
				const { state, view, phone } = seenIn(props, model);
				const today = wallAt(model.now).day;
				const go = (change: Partial<CalendarState>) =>
					Router.push(routes, routeAt(props, { ...state, ...change })).pipe(Command.asNoop);
				const write = (change: Partial<CalendarState> = {}) =>
					Router.replace(routes, routeAt(props, { ...state, ...change })).pipe(Command.asNoop);
				const toGrid = () => HtmlCommand.focus(gridRef(view), () => Component.noop);
				const shown = () => shownIn(props, model, $.queries, $.reads);
				return CalendarMessage.match(asked, {
					Measured: ({ width }) =>
						width === 0 || width === model.width
							? model
							: $.set({
									...model,
									width,
									aside: model.aside && width < WIDE && phone === width < PHONE,
									opened: phone === width < PHONE ? model.opened : null
								}),
					MeasuredMonth: ({ height }) => (height === 0 ? model : { ...model, height }),
					PassedMinute: ({ now }) => ({ ...model, now }),
					WroteAddress: () => $.run(write()),
					KeptState: () => $.emit(PageEvents.Chose({ key, choice: choiceOf(state) })),
					Stepped: ({ by }) => $.run(go({ day: stepFrom(view, state.day, by) })),
					PickedToday: () => (state.day === today ? model : $.run(go({ day: today }))),
					PickedView: ({ view }) => (state.view === view ? model : $.run(go({ view }))),
					PickedDay: ({ day }) => $.set({ ...model, aside: false }).run(go({ day })),
					OpenedDay: ({ day }) => $.run(go({ view: 'day', day })),
					BrowsedMonth: ({ month }) => ({ ...model, month: { of: state.day, month } }),
					ToggledRoom: ({ id }) => {
						const { all, offered } = shown();
						const known = all.map((room) => room.id);
						const found = offeredIn($.queries.found).entries.filter((each) => each.id === id);
						return $.set({ ...model, named: [...model.named, ...found] }).run(
							write({ ticks: tickedAfter(state.ticks, id, known, offered.complete) })
						);
					},
					ToggledEvery: ({ ticked }) => $.run(write({ ticks: ticked ? EVERY : NONE })),
					TypedRoom: ({ text }) => ({ ...model, text }),
					PausedTyping: ({ text }) => ({ ...model, word: text.trim() }),
					ToggledAside: ({ open }) => ({ ...model, aside: open }),
					WentToMonth: () =>
						model.width < WIDE ? { ...model, aside: true } : $.run(FocusSmallMonth.make({})),
					LeftAside: () => $.run(toGrid()),
					OpenedEntry: ({ id, place }) => {
						const anchor = entryId(place, id);
						const isSame = model.opened?.id === id && model.opened.place === place;
						return {
							...model,
							focused: anchor,
							last: anchor,
							opened: isSame ? null : { id, place }
						};
					},
					FocusedEntry: ({ id, place }) => ({ ...model, focused: entryId(place, id) }),
					PressedArrow: ({ key }) => {
						const { spots } = shown().drawn;
						const current = spots.find(({ id }) => id === model.focused) ?? spots[0];
						const next = current && spotAfter(spots, current, key);
						return next
							? $.set({ ...model, focused: next.id }).run(
									HtmlCommand.focus(EntryRef.at(next.id), () => Component.noop)
								)
							: model;
					},
					ClosedCard: ({ id }) => (model.opened?.id === id ? { ...model, opened: null } : model),
					LostEntry: () => $.set({ ...model, opened: null }).run(toGrid()),
					WasRefused: ({ at }) =>
						$.set({ ...model, opened: null, refusedAt: at }).run(
							RereadWeeks.make({}),
							FocusIfLost.make({ ref: Heading }).pipe(Command.asNoop)
						),
					PickedAction: ({ action }) => {
						const row = model.opened && shown().rows.get(model.opened.id);
						if (!row) return model;
						const { record, withheld, locked, labels, available } = row;
						return $.set({ ...model, opened: null }).emit(
							action === kit.update?.actionName
								? PageEvents.OpenedForm({ id: record.id })
								: PageEvents.Asked({
										action,
										row: { record, withheld, locked, labels, available }
									})
						);
					},
					Moved: ({ id, from, to, column }) => {
						const { stored, rows, byId, all, drawn } = shown();
						const [row, now] = [stored.get(id), rows.get(id)];
						if (!row || !now) return model;
						const before = byId.get(entries.roomIn(now));
						const isAmongRooms = drawn.columns.some(({ head }) => 'name' in head);
						const after = isAmongRooms
							? all.find((room) => roomKey(room.id) === column)
							: undefined;
						const cell = moves.cellFor(
							{ row, now, name: entries.entryOf(now, props.person, before).title },
							{ from, to },
							{ before, after },
							{
								person: props.person,
								place: { route: props.route, path: pathOf(props), at: 'calendar', index: 0 }
							}
						);
						if (!cell) return model;
						const next = entryId(column, id);
						return $.set({ ...model, opened: null, focused: next, last: next })
							.send(TypedCells, CellsMessage.Typed({ cell }))
							.run(HtmlCommand.focus(EntryRef.at(next), () => Component.noop));
					},
					CameBack: ({ turn }) => {
						const refused = moves.refusedIn($.reads.cells);
						if (refused?.turn !== turn) return model;
						const spot = shown().drawn.spots.find(({ entry }) => entry === refused.id);
						if (spot)
							return $.set({ ...model, focused: spot.id, last: spot.id }).run(
								FocusIfLost.make({ ref: EntryRef.at(spot.id) }).pipe(Command.asNoop),
								RereadWeeks.make({})
							);
						const { name, told } = refused;
						return $.set(model)
							.send(TypedCells, CellsMessage.Dropped({ turn }))
							.send(
								ToastProvider,
								failedToast(`cell ${turn}`, `${name} was not moved`, told?.reason ?? '')
							);
					},
					ClosedNote: ({ turn }) => $.send(TypedCells, CellsMessage.Dropped({ turn })),
					PressedAgain: ({ turn }) => $.send(TypedCells, CellsMessage.Resent({ turn })),
					Landed: () => {
						const { last } = model;
						const isThere = shown().drawn.spots.some(({ id }) => id === last);
						const ref = last !== null && isThere ? EntryRef.at(last) : gridRef(view);
						return $.run(FocusIfLost.make({ ref }).pipe(Command.asNoop));
					}
				});
			},
			subscriptions: ({ model, props, queries }) => {
				if (!isOpen(props)) return [];
				const { now, opened, text, word, aside } = model;
				const { route, kept, letters, busy } = props;
				const { state, mondays } = seenIn(props, model);
				const isRefused = resultsIn(queries.weeks, mondays).some(refusalIn);
				const isWaiting = text.trim() !== word;
				const { isRead, drawn } = opened
					? shownIn(props, model, queries)
					: { isRead: false, drawn: undefined };
				const isLost =
					opened !== null &&
					isRead &&
					!drawn?.spots.some(({ id }) => id === entryId(opened.place, opened.id));
				const rows: ReadonlyArray<readonly [string, CalendarMessage]> = [
					['j', CalendarMessage.Stepped({ by: 1 })],
					['n', CalendarMessage.Stepped({ by: 1 })],
					['k', CalendarMessage.Stepped({ by: -1 })],
					['p', CalendarMessage.Stepped({ by: -1 })],
					['t', CalendarMessage.PickedToday()],
					['g', CalendarMessage.WentToMonth()],
					...VIEWS.flatMap(({ value }, index) =>
						[value.slice(0, 1), String(index + 1)].map(
							(letter) => [letter, CalendarMessage.PickedView({ view: value })] as const
						)
					)
				];
				return [
					Subscription.make('minute', now, () =>
						Stream.fromEffect(
							Effect.sleep('1 minute').pipe(
								Effect.andThen(Clock.currentTimeMillis),
								Effect.map((now) => CalendarMessage.PassedMinute({ now }))
							)
						)
					),
					!isWritten(route.search) &&
						Subscription.make('address', null, () =>
							Stream.succeed(CalendarMessage.WroteAddress())
						),
					isWritten(route.search) &&
						!isKept(state, kept[key]) &&
						Subscription.make('kept', JSON.stringify(choiceOf(state)), () =>
							Stream.succeed(CalendarMessage.KeptState())
						),
					isWaiting &&
						Subscription.make('typing', text, (text) =>
							Stream.fromEffect(
								Effect.as(Effect.sleep('300 millis'), CalendarMessage.PausedTyping({ text }))
							)
						),
					isLost &&
						Subscription.make('lost', opened.id, () => Stream.succeed(CalendarMessage.LostEntry())),
					isRefused &&
						Subscription.make('refused', null, () =>
							Stream.fromEffect(Effect.sync(() => CalendarMessage.WasRefused({ at: Date.now() })))
						),
					letters &&
						!busy &&
						!aside &&
						HtmlSubscription.shortcuts(rows.map(([key, message]) => ({ key, message })))
				];
			},
			head: () => [Head.title(calendar.title)],
			view: (h, model) => {
				const { person, saved } = h.props;
				const { now, width, focused, opened, aside, text, word } = model;
				const shown = shownIn(h.props, model, h.queries, h.reads);
				const { state, phone, view, mondays, drawn, all, ticked, byId, rows, cut } = shown;
				const results = resultsIn(h.queries.weeks, mondays);
				const [refused] = results.flatMap((result) => refusalIn(result) ?? []);
				if (refused === 'Denied')
					return message(
						h,
						Heading,
						calendar.title,
						`You do not have the right to see ${noun.other}.`
					);

				const { day, ticks } = state;
				const { days, spots } = drawn;
				const today = wallAt(now).day;
				const [first = day, last = day] = [days[0], days.at(-1)];
				const title = titleFor(
					view,
					day,
					phone,
					view === 'month' ? monthOn(day) : periodText(days)
				);
				const isBeside = !phone && width >= WIDE;
				const current = spots.some(({ id }) => id === focused) ? focused : spots[0]?.id;
				const counted = (count: number) =>
					`${count.toLocaleString('en')} ${count === 1 ? noun.one : noun.other}`;
				const [from, to] = [instantOf(first), instantOf(daysAfter(last, 1))];
				const drawnIds = [...rows.values()].filter((row) => {
					const { [calendar.start]: start, [calendar.end]: end } = row.record as Readonly<
						Record<string, unknown>
					>;
					const isSeen = beside === undefined || isTicked(ticks, entries.roomIn(row));
					return isSeen && Number(start) < to && Number(end) > from;
				});
				const spoken = {
					day: spokenDayOn(day),
					week: `Week of ${spokenDayOn(first)}`,
					month: monthOn(day)
				}[view];
				const isNone = shown.isRead && all.length > 0 && ticked.length === 0;
				const isCut = cut.size > 0;
				const hasFailed = !shown.isRead && results.some(AsyncResult.isFailure);
				const failure = hasFailed
					? refused
						? `The server refuses the ${noun.other} of these days.`
						: `Failed to load the ${noun.other}. Trying again.`
					: '';
				const [stale = ''] = results
					.map((result) => noticeOn('The calendar', result, saved))
					.filter(Boolean);
				const missing = {
					day: 'this day',
					week: 'this week',
					month: 'this month'
				}[view];
				const notices = [
					failure || stale,
					isNone &&
						(isBeside
							? `Choose a ${rooms.one} on the left to see its ${noun.other}.`
							: `Choose a ${rooms.one} under "${asideTitle}" to see its ${noun.other}.`),
					isCut &&
						`Too many ${noun.other} for ${missing}, so some are missing.${beside === undefined ? '' : ` Choose fewer ${rooms.other} to see each of them.`}`
				].flatMap((text) => (text ? [text] : []));
				const noticeRow =
					notices.length > 0 &&
					h.div
						.class('flex flex-col gap-1 border-b bg-background px-3 py-2')
						.attr('role', 'status')
						.children(
							notices.map((text) =>
								h.p
									.key(text)
									.class('flex items-center gap-2')
									.children(Icon(h, CircleAlertIcon, 'size-4 shrink-0'), text)
							)
						);

				const events = {
					onOpen: (picked: typeof Block.Type) => CalendarMessage.OpenedEntry(picked),
					onFocus: (picked: typeof Block.Type) => CalendarMessage.FocusedEntry(picked),
					onArrow: (pressed: { readonly key: string }) => CalendarMessage.PressedArrow(pressed),
					onDay: ({ day }: { readonly day: string }) => CalendarMessage.OpenedDay({ day }),
					current: current ?? undefined,
					opened: opened ? entryId(opened.place, opened.id) : undefined,
					now
				};
				const label = `${calendar.title}, ${spoken}`;
				const grid =
					view === 'month'
						? h.div.class('flex h-full min-h-0 flex-col gap-3').children(
								noticeRow &&
									h.div.class('overflow-hidden rounded-md border *:border-b-0').children(noticeRow),
								h.div.class('min-h-0 flex-1').children(
									MonthGrid(h, {
										...events,
										label,
										month: day,
										weeks: drawn.weeks,
										phone,
										counted,
										onHeight: ({ height }) => CalendarMessage.MeasuredMonth({ height })
									})
								)
							)
						: TimeGrid(h, {
								...events,
								label,
								zone: zoneOn(from),
								columns: drawn.columns,
								bars: drawn.bars,
								notice: noticeRow || undefined,
								...(kit.mayChange(person) && {
									onMove: (moved: Moved) => CalendarMessage.Moved(moved)
								})
							});

				const month = model.month?.of === day ? model.month.month : day;
				const isKeptRoom = (id: string) => ticks.only && isTicked(ticks, id);
				const found = Option.getOrElse(AsyncResult.value(h.queries.found), () => NO_CHOICES);
				const more = found.entries
					.filter(({ id }) => !byId.has(id))
					.map(({ id, label, note }) => ({ id, name: label || id, note, color: colorOf(id) }));
				const side = (parts?: { readonly initialFocus: Views.Part<string, [], never> }) =>
					calendarSide(
						h,
						{
							...(parts && { initialFocus: parts.initialFocus }),
							day,
							month,
							today,
							shown: view === 'month' ? [] : days,
							onDay: ({ day }) => CalendarMessage.PickedDay({ day }),
							onMonth: ({ month }) => CalendarMessage.BrowsedMonth({ month }),
							rooms:
								all.length === 0
									? undefined
									: {
											title: capital(rooms.other),
											find: `Find a ${rooms.one}`,
											all,
											found: [
												...roomsFound(
													all,
													text,
													word === '' ? [] : found.entries.map(({ id }) => id),
													isKeptRoom
												),
												...(text.trim() === '' ? [] : more)
											],
											text,
											isTicked: (id) => isTicked(ticks, id),
											onToggle: ({ id }) => CalendarMessage.ToggledRoom({ id }),
											onEvery: ({ ticked }) => CalendarMessage.ToggledEvery({ ticked }),
											onText: ({ text }) => CalendarMessage.TypedRoom({ text })
										}
						},
						phone
					);

				const tap = phone ? 'h-10 px-3' : '';
				const icon = phone ? 'size-10' : '';
				const onAside = {
					RequestedOpen: () => undefined,
					RequestedClose: () => CalendarMessage.ToggledAside({ open: false }),
					Settled: () => undefined
				};
				const buttons = [
					!isBeside &&
						Button(h, {
							variant: 'outline',
							size: 'icon',
							class: cn(icon, 'aria-expanded:bg-muted'),
							onPress: CalendarMessage.ToggledAside({ open: !aside })
						})
							.key('aside')
							.id(`${POPUP}-button`)
							.attrs({
								'aria-label': asideTitle,
								title: asideTitle,
								'aria-haspopup': 'dialog',
								'aria-expanded': `${aside}`
							})
							.children(Icon(h, CalendarRangeIcon)),
					Button(h, {
						variant: 'outline',
						size: 'default',
						class: tap,
						onPress: CalendarMessage.PickedToday()
					})
						.key('today')
						.children('Today'),
					Button(h, {
						variant: 'outline',
						size: 'icon',
						class: icon,
						onPress: CalendarMessage.Stepped({ by: -1 })
					})
						.key('previous')
						.attrs({ 'aria-label': `Previous ${view}`, title: `Previous ${view}` })
						.children(Icon(h, ChevronLeftIcon)),
					Button(h, {
						variant: 'outline',
						size: 'icon',
						class: icon,
						onPress: CalendarMessage.Stepped({ by: 1 })
					})
						.key('next')
						.attrs({ 'aria-label': `Next ${view}`, title: `Next ${view}` })
						.children(Icon(h, ChevronRightIcon))
				];
				const onView = (value: string) => {
					const picked = VIEWS.find((each) => each.value === value);
					return picked && CalendarMessage.PickedView({ view: picked.value });
				};
				const heading = h.h1
					.ref(Heading)
					.class(cn(HEADING, phone ? 'min-h-10 truncate leading-10' : 'whitespace-nowrap'))
					.attr('tabindex', '-1')
					.children(title);

				const row = opened && rows.get(opened.id);
				const room = row ? byId.get(entries.roomIn(row)) : undefined;
				const refusedMove = moves.refusedIn(h.reads.cells);
				const back = refusedMove && spots.find(({ entry }) => entry === refusedMove.id);
				const hasArrived = refusedMove?.late && moves.isStoredIn(shown.stored, refusedMove);
				return h.div
					.class(
						cn(
							'flex h-full min-h-96 flex-col text-sm',
							phone
								? 'gap-3 p-4 [--gutter:3rem]'
								: 'gap-6 px-4 py-4 [--gutter:3.25rem] md:py-6 lg:px-6 xl:px-8 2xl:px-16'
						)
					)
					.onMount(WatchSize().pipe(Mount.map(({ width }) => CalendarMessage.Measured({ width }))))
					.children(
						h.p
							.class('sr-only')
							.attr('role', 'status')
							.children(
								shown.isRead
									? `${spoken}, ${counted(drawnIds.length)}`
									: failure || `Loading ${noun.other}...`
							),
						phone
							? h.div
									.key('phone')
									.class('contents')
									.children(
										heading,
										h.div.class('flex shrink-0 items-center gap-2').children(
											buttons,
											h.div.class('min-w-28 flex-1 [&_[data-slot=select-trigger]]:h-10').children(
												Select(h, {
													props: {
														label: 'View',
														items: VIEWS.filter(({ value }) => value !== 'week'),
														value: view,
														size: 'default',
														side: 'bottom'
													},
													onEmit: { Picked: ({ value }) => onView(value) }
												})
											)
										)
									)
							: h.div
									.key('bar')
									.class('flex shrink-0 flex-wrap items-center gap-4')
									.children(
										heading,
										h.div.class('ml-auto flex flex-wrap items-center justify-end gap-4').children(
											h.div.class('flex items-center gap-2').children(buttons),
											Tabs(h, {
												props: { value: view, tabs: VIEWS.map(({ value }) => ({ value })) },
												onEmit: { Selected: ({ value }) => onView(value) },
												view: (tabs) =>
													tabs.root(h.div.class('contents')).children(
														TabsList(h, tabs)
															.attr('aria-label', 'View')
															.children(
																VIEWS.map(({ value, label }) =>
																	TabsTrigger(h, tabs, value).children(label)
																)
															)
													)
											})
										)
									),
						h.div
							.key('body')
							.class('flex min-h-0 flex-1 gap-6')
							.children(
								isBeside &&
									h.aside
										.key('aside')
										.id(SIDE)
										.class('-m-1 flex w-51 shrink-0 flex-col gap-4 overflow-hidden p-1')
										.attr('aria-label', asideTitle)
										.onMount(EscapeIn().pipe(Mount.map(() => CalendarMessage.LeftAside())))
										.children(side()),
								h.div.key('grid').class('relative min-w-0 flex-1').children(grid)
							),
						!isBeside &&
							(phone
								? Drawer(h, {
										key: 'aside drawer',
										props: { open: aside, id: POPUP },
										onEmit: { ...onAside, Snapped: () => undefined },
										view: (drawer) =>
											DrawerContent(h, drawer, { class: 'relative' }).children(
												DrawerHandle(h),
												drawer
													.title(h.h2.class('shrink-0 p-4 text-center font-medium'))
													.children(asideTitle),
												Button(h, {
													variant: 'ghost',
													size: 'icon-sm',
													class: 'absolute top-6.5 right-2 size-10',
													element: drawer.close(h.button)
												})
													.attr('aria-label', 'Close')
													.children(Icon(h, XIcon)),
												h.div
													.class('flex min-h-0 flex-col gap-3 overflow-y-auto pb-4')
													.children(side(drawer))
											)
									})
								: Popover(h, {
										key: 'aside popover',
										props: {
											open: aside,
											id: POPUP,
											triggerId: `${POPUP}-button`,
											align: 'start',
											sideOffset: 4,
											collisionPadding: 8
										},
										onEmit: onAside,
										view: (popover) =>
											PopoverContent(h, popover, { class: 'w-57 gap-4 p-4' })
												.attr('aria-label', asideTitle)
												.children(side(popover))
									})),
						refusedMove &&
							h
								.el('template')
								.key(`${hasArrived ? 'arrived' : 'came back'} ${refusedMove.turn}`)
								.onMount(
									Drawn().pipe(
										Mount.map(() =>
											(hasArrived ? CalendarMessage.ClosedNote : CalendarMessage.CameBack)({
												turn: refusedMove.turn
											})
										)
									)
								),
						refusedMove &&
							back &&
							!hasArrived &&
							CalendarNote(h, {
								anchor: back.id,
								reason: refusedMove.told?.reason ?? '',
								onAgain: refusedMove.late
									? CalendarMessage.PressedAgain({ turn: refusedMove.turn })
									: undefined,
								onClose: CalendarMessage.ClosedNote({ turn: refusedMove.turn })
							}),
						opened &&
							row &&
							Card(h, {
								row,
								entry: entries.entryOf(row, person, room),
								room,
								anchor: entryId(opened.place, opened.id),
								person,
								phone,
								now,
								onAction: ({ actionName }) => CalendarMessage.PickedAction({ action: actionName }),
								onClose: CalendarMessage.ClosedCard({ id: opened.id })
							})
					);
			}
		})
		.pipe(Component.provide(layer));
};
