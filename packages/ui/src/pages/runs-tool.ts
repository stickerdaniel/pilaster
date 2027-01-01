import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Subscription, UiSchema, type View } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import {
	Button,
	CircleAlertIcon,
	CircleCheckIcon,
	CircleStopIcon,
	ClockIcon,
	cn,
	Drawer,
	DrawerContent,
	DrawerHandle,
	failedToast,
	Icon,
	ListChecksIcon,
	Popover,
	PopoverContent,
	SCROLL_RING,
	ScrollStop,
	ToastProvider,
	XIcon,
	type IconData
} from '#repo/components/internal';
import { OwnRun } from '#repo/core/internal';
import { warnBeforeClosing } from '../action/warn-before-closing.ts';
import { WantedRun } from '../bell.ts';
import { focusHeading } from '../focus.ts';
import { RefreshRows } from '../resource/panel-queries.ts';
import { Side } from './archive.ts';
import type { Desk } from './desk.ts';
import {
	Exporting,
	ExportStep,
	newsOfExport,
	rowsOf,
	shareOf,
	titleOfExport
} from './export-texts.ts';
import { StartedExport } from './exporting.ts';
import { ShrinkInto } from './fly.ts';
import { PAGE_ITSELF } from './content.ts';
import { Choice, Kept } from './person-store.ts';
import { NO_ANSWER } from './run-result.ts';
import { givenBy, isImport, isOver, leftOutOf, progressOf, type RunKit } from './run-texts.ts';
import { ring, RunEventFields, runNewsOf, runRowOf } from './runs.ts';
import { EndedOnPage, GoingRun } from './selection.ts';

const READ_RUNS = 'read-runs';
const PANEL = 'runs-panel';
const TITLE = 'Your actions';
const ONE_TURN = 40;
const JUST = 60_000;
const UNMADE: ExportStep = { done: 0, stands: { _tag: 'Stopped', why: 'unmade' } };
const FocusHeading = Command.make('FocusHeading', {}, () =>
	typeof HTMLElement === 'undefined' ? Effect.void : Effect.forkDetach(focusHeading)
);
const CLOSE = { variant: 'ghost', size: 'icon' } as const;

const ToolProps = Schema.Struct({
	runs: Schema.NullOr(Schema.Array(OwnRun)),
	at: Schema.Number,
	person: Schema.String,
	page: Schema.String,
	stored: Kept,
	going: Schema.Array(GoingRun),
	ended: Schema.Array(EndedOnPage),
	exporting: StartedExport,
	busy: Schema.Boolean,
	wanted: Schema.NullOr(WantedRun)
});
type ToolProps = typeof ToolProps.Type;

const ToolEvents = UiSchema.TaggedEnum({
	Repeated: { run: GoingRun },
	Shown: {
		resource: Schema.String,
		records: RunEventFields.Shown.records,
		side: Schema.NullOr(Side)
	},
	Chose: { key: Schema.String, choice: Schema.NullOr(Choice) },
	SetExport: { exporting: StartedExport },
	AskedForAction: { ...RunEventFields.AskedForMany, row: Schema.Null, opener: Schema.String }
});

const ToolMessage = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	Pressed: {},
	Closed: {},
	Settled: {},
	Wrote: { step: ExportStep },
	CanceledExport: {},
	ClosedExport: {},
	Arrived: { opens: Schema.Boolean },
	GaveRows: { id: Schema.String },
	Saw: { ids: Schema.Array(Schema.String) },
	Opened: { id: Schema.String, failure: Schema.NullOr(Schema.String) },
	Followed: {
		started: Schema.Array(GoingRun),
		over: Schema.Array(OwnRun),
		moved: Schema.Boolean,
		shown: Schema.Boolean,
		leftOut: Schema.Boolean,
		exports: Schema.Boolean,
		wants: Schema.NullOr(WantedRun)
	},
	...RunEventFields
});

const number = (count: number) => count.toLocaleString('en');
const union = (...lists: ReadonlyArray<readonly string[]>) => [...new Set(lists.flat())];

const begunHere = ({ id, resource, action, count }: GoingRun, began: number): OwnRun => ({
	id,
	resource,
	action,
	began,
	count,
	done: 0,
	left: count ?? 0,
	stands: { _tag: 'Waiting', before: 0 }
});

const withCount = (run: OwnRun, known: GoingRun | undefined): OwnRun => {
	const count = run.count ?? known?.count ?? null;
	return run.stands._tag === 'Waiting' && run.stands.before === 0 && count !== null
		? { ...run, count, stands: { _tag: 'Working', done: 0, total: count, beside: 0 } }
		: { ...run, count };
};

const placeOf = ({ stands }: OwnRun) =>
	stands._tag === 'Working' ? -1 : stands._tag === 'Waiting' ? stands.before : Infinity;

export const runsNow = ({
	runs,
	going,
	at
}: Pick<ToolProps, 'runs' | 'going' | 'at'>): readonly OwnRun[] => {
	const known = new Set(runs?.map(({ id }) => id));
	const before = (runs ?? []).filter((run) => !isOver(run)).length;
	const begun = going
		.filter(({ id }) => !known.has(id))
		.map((run, index) => {
			const begun = begunHere(run, at);
			return { ...begun, stands: { _tag: 'Waiting' as const, before: before + index } };
		});
	return [...begun, ...(runs ?? [])]
		.map((run) =>
			withCount(
				run,
				going.find(({ id }) => id === run.id)
			)
		)
		.toSorted((a, b) => (placeOf(a) === placeOf(b) ? 0 : placeOf(a) - placeOf(b)));
};

const overIn = ({ runs, going }: Pick<ToolProps, 'runs' | 'going'>) =>
	(runs ?? []).filter((run) => isOver(run) && !going.some(({ id }) => id === run.id));

const sendingIn = ({ going }: ToolProps, given: readonly string[]) =>
	going.flatMap(({ id, parts }) => (parts && !given.includes(id) ? [{ id, parts }] : []));

const arrivesFrom = (props: ToolProps, given: readonly string[], run: OwnRun) => {
	if (!isImport(run) || isOver(run)) return null;
	if (sendingIn(props, given).some(({ id }) => id === run.id)) return 'here';
	const stands = props.runs?.find(({ id }) => id === run.id)?.stands;
	return stands?._tag === 'Working' && stands.total > 0 ? null : 'elsewhere';
};

const readIn = ({ stored }: ToolProps) => {
	const read = stored[READ_RUNS];
	return typeof read === 'object' ? read : {};
};

const start = (exporting: ToolProps['exporting']): Exporting | null =>
	exporting?.runs ? { ...exporting, done: 0, stands: { _tag: 'Working' } } : null;

const isWorking = (exporting: Exporting | null) => exporting?.stands._tag === 'Working';
const isPast = (exporting: Exporting | null) =>
	exporting?.stands._tag === 'Saved' || exporting?.stands._tag === 'Canceled';

const unreadIn = (props: ToolProps) =>
	runsNow(props).filter((run) => isOver(run) && !(run.id in readIn(props)));

interface Label {
	readonly icon: IconData | { readonly share: number };
	readonly color?: string;
	readonly long: string;
	readonly short: string;
	readonly waiting: number;
}

const labelOf = (
	exporting: Exporting | null,
	runs: readonly OwnRun[],
	isNew: (run: OwnRun) => boolean,
	kitOf: (resource: string) => RunKit | undefined
): Label => {
	const waiting = runs.filter(({ stands }) => stands._tag === 'Waiting').length;
	if (exporting && isWorking(exporting)) {
		const share = shareOf(exporting);
		const short = share === undefined ? rowsOf(exporting) : `${share}%`;
		const long = `${titleOfExport(exporting, kitOf(exporting.resource))} ${short}`;
		return { icon: { share: share ?? 0 }, long, short, waiting };
	}
	for (const run of runs) {
		const { stands } = run;
		if (stands._tag !== 'Working') continue;
		const gives = givenBy(run, kitOf(run.resource));
		const share = Math.floor((stands.done / Math.max(stands.total, 1)) * 100);
		const long = progressOf(stands, gives);
		const short = gives && stands.total === 0 ? long : `${share}%`;
		return { icon: { share }, long, short, waiting };
	}
	if (waiting > 0) {
		const text = `${number(waiting)} waiting`;
		return { icon: ClockIcon, long: text, short: text, waiting: 0 };
	}
	if (exporting?.stands._tag === 'Stopped')
		return {
			icon: CircleStopIcon,
			color: 'text-warning',
			long: 'Export stopped',
			short: 'Stopped',
			waiting: 0
		};
	if (exporting?.stands._tag === 'Saved')
		return {
			icon: CircleCheckIcon,
			color: 'text-success',
			long: 'File saved',
			short: 'Saved',
			waiting: 0
		};
	const ended = runs.filter(
		(run) => isNew(run) && run.stands._tag === 'Ended' && run.stands.how !== 'canceled'
	);
	const leftOut = ended.reduce((sum, run) => sum + leftOutOf(run), 0);
	if (leftOut > 0) {
		const text = `${number(leftOut)} left out`;
		return { icon: CircleAlertIcon, color: 'text-warning', long: text, short: text, waiting: 0 };
	}
	const cut = ended.find(({ stands }) => stands._tag === 'Ended' && stands.how !== 'done');
	if (cut) {
		const text = cut.stands._tag === 'Ended' && cut.stands.how === 'failed' ? 'Failed' : 'Stopped';
		return { icon: CircleStopIcon, color: 'text-warning', long: text, short: text, waiting: 0 };
	}
	const [done] = ended;
	if (!done) return { icon: ListChecksIcon, long: '', short: '', waiting: 0 };
	const kit = kitOf(done.resource);
	const gives = givenBy(done, kit);
	if (gives) {
		const text = done.result?._tag === 'File' ? 'File ready' : 'Done';
		return { icon: CircleCheckIcon, color: 'text-success', long: text, short: text, waiting: 0 };
	}
	const noun = kit?.noun;
	return {
		icon: CircleCheckIcon,
		color: 'text-success',
		long: noun
			? `${number(done.done)} ${done.done === 1 ? noun.one : noun.other} done`
			: `${number(done.done)} done`,
		short: `${number(done.done)} done`,
		waiting: 0
	};
};

export const runsToolOf = (desks: ReadonlyMap<string, Desk>) => {
	const kitOf = (resource: string) => desks.get(resource)?.pages().kit;
	const RunRow = runRowOf(kitOf);
	const RunNews = runNewsOf(kitOf);
	const ExportRow = Component.lazy('ExportRow', () =>
		import('./export-row.ts').then(({ exportRowOf }) => exportRowOf(kitOf))
	);
	const Trigger = Html.ref('RunsTrigger', 'button');

	const arrive = (run: GoingRun) =>
		ShrinkInto.make({ ref: Trigger }).pipe(
			Command.map(() =>
				ToolMessage.Arrived({
					opens: isImport(run) || run.count === null || run.count > ONE_TURN
				})
			)
		);

	const reread = (runs: readonly OwnRun[]) =>
		union(runs.map(({ resource }) => resource)).map((resource) =>
			RefreshRows.make({ resource }).pipe(Command.asNoop)
		);

	return Html.component({
		name: 'RunsTool',
		props: ToolProps,
		model: Schema.Struct({
			phone: Schema.NullOr(Schema.Boolean),
			open: Schema.Boolean,
			byItself: Schema.Boolean,
			leaves: Schema.Boolean,
			exporting: Schema.NullOr(Exporting),
			top: Schema.Array(Schema.String),
			told: Schema.Array(Schema.String),
			given: Schema.Array(Schema.String),
			opening: Schema.Array(
				Schema.Struct({
					id: Schema.String,
					name: Schema.String,
					turn: Schema.Int,
					begun: Schema.Boolean
				})
			)
		}),
		message: ToolMessage,
		events: ToolEvents,
		restore: false
	}).make({
		init: ($) =>
			$.set({
				phone: null,
				open: start($.props.exporting) !== null,
				byItself: true,
				leaves: false,
				exporting: start($.props.exporting),
				top: [],
				told: [],
				given: [],
				opening: []
			}).run(
				...$.props.going.map(arrive),
				...reread(overIn($.props).filter(({ began }) => began > $.props.at - JUST))
			),
		onPropsChange: (props, previous) => {
			const before = new Set(previous.going.map(({ id }) => id));
			const overBefore = new Set(overIn(previous).map(({ id }) => id));
			const endedBefore = new Set(previous.ended.map(({ id }) => id));
			const here = props.ended.filter(
				({ id, page }) => !endedBefore.has(id) && page === props.page
			);
			const runs = new Map(props.runs?.map((run) => [run.id, run]));
			return ToolMessage.Followed({
				started: props.going.filter(({ id }) => !before.has(id)),
				over: previous.runs
					? overIn(props).filter(({ id }) => !before.has(id) && !overBefore.has(id))
					: [],
				moved: props.page !== previous.page,
				exports: props.exporting?.runs === true && !previous.exporting?.runs,
				wants: props.wanted?.turn === previous.wanted?.turn ? null : props.wanted,
				shown: here.some(({ shown }) => shown !== null),
				leftOut: here.some(({ id, shown }) => {
					const run = runs.get(id);
					return !shown && run !== undefined && leftOutOf(run) > 0;
				})
			});
		},
		update: ($, message) => {
			const { model } = $;
			const opened = (byItself: boolean) => ({
				...model,
				open: true,
				byItself,
				leaves: false,
				top: [],
				told: []
			});
			const asksFor = ({ id, name }: { readonly id: string; readonly name: string }) => {
				const before = model.opening.find((each) => each.id === id);
				if (before && !before.begun) return model;
				const next = { id, name, turn: (before?.turn ?? 0) + 1, begun: false };
				return {
					...model,
					opening: [...model.opening.filter((each) => each !== before), next]
				};
			};
			const left = (model: typeof $.model) =>
				$.set({ ...model, exporting: null })
					.emit(ToolEvents.SetExport({ exporting: null }))
					.run(FocusHeading.make({}).pipe(Command.asNoop));
			const wrote = (step: ExportStep) => {
				const next = $.set({
					...model,
					exporting: model.exporting && { ...model.exporting, ...step }
				});
				const { exporting } = $.props;
				return step.stands._tag === 'Working' || !exporting
					? next
					: next.emit(ToolEvents.SetExport({ exporting: { ...exporting, runs: false } }));
			};
			return ToolMessage.match(message, {
				ChangedPhone: ({ phone }) => $.set({ ...model, phone }),
				Pressed: () => $.set(model.open ? { ...model, open: false } : opened(false)),
				Closed: () => $.set({ ...model, open: false }),
				Settled: () => (!model.open && isPast(model.exporting) ? left(model) : model),
				Wrote: ({ step }) => wrote(step),
				CanceledExport: () =>
					model.exporting && isWorking(model.exporting)
						? wrote({ done: model.exporting.done, stands: { _tag: 'Canceled' } })
						: model,
				ClosedExport: () => left(model),
				GaveRows: ({ id }) => $.set({ ...model, given: [...model.given, id] }),
				Arrived: ({ opens }) => $.set(opens && !model.open && !$.props.busy ? opened(true) : model),
				Saw: ({ ids }) => {
					const runs = new Set($.props.runs?.map(({ id }) => id));
					const gone = Object.keys(readIn($.props)).filter((id) => !runs.has(id));
					return $.set(
						model.open
							? { ...model, top: union(model.top, ids) }
							: { ...model, told: union(model.told, ids) }
					).emit(
						ToolEvents.Chose({
							key: READ_RUNS,
							choice: {
								...Object.fromEntries(gone.map((id) => [id, undefined])),
								...Object.fromEntries(ids.map((id) => [id, true]))
							}
						})
					);
				},
				Followed: ({ started, over, moved, shown, leftOut, exports, wants }) => {
					const next = wants
						? wants.file === null
							? { ...opened(false), top: [wants.id] }
							: asksFor({ id: wants.id, name: wants.file })
						: exports
							? { ...opened(true), exporting: start($.props.exporting) }
							: moved
								? { ...model, open: false, leaves: true, told: [] }
								: shown
									? { ...model, open: false }
									: leftOut && !model.open && !$.props.busy
										? opened(true)
										: model;
					const followed = $.set(next).run(...started.map(arrive), ...reread(over));
					return moved && !model.open && isPast(model.exporting)
						? followed.emit(ToolEvents.SetExport({ exporting: null }))
						: followed;
				},
				Repeated: ({ after, ...run }) => {
					const { ended, page } = $.props;
					const from = ended.find(({ id }) => id === after) ?? { opener: PAGE_ITSELF, page };
					const { opener, page: began } = from;
					return $.emit(
						ToolEvents.Repeated({ run: { ...run, opener, page: began, count: run.ids.length } })
					);
				},
				AskedForFile: (asked) => $.set(asksFor(asked)),
				Opened: ({ id, failure }) => {
					const { opening } = model;
					if (failure === null)
						return $.set({
							...model,
							opening: opening.map((each) => (each.id === id ? { ...each, begun: true } : each))
						});
					const name = opening.find((each) => each.id === id)?.name;
					const next = $.set({ ...model, opening: opening.filter((each) => each.id !== id) });
					return failure === '' || name === undefined
						? next
						: next.send(ToastProvider, failedToast(id, `${name} could not be opened`, failure));
				},
				AskedForMany: (asked) =>
					$.emit(ToolEvents.AskedForAction({ ...asked, row: null, opener: PAGE_ITSELF })),
				Shown: ({ id, resource, records }) => {
					const run = $.props.runs?.find((each) => each.id === id);
					const action = run && kitOf(resource)?.actionNamed(run.action);
					const [side, ...others] = action?.when['archived'] ?? [];
					return $.emit(
						ToolEvents.Shown({
							resource,
							records,
							side: side === undefined || others.length > 0 ? null : side ? 'archived' : 'active'
						})
					);
				}
			});
		},
		subscriptions: ({ model: { open, exporting, given, opening }, props }) => {
			const sending = sendingIn(props, given);
			const seen = unreadIn(props).filter(
				(run) =>
					open ||
					(run.stands._tag === 'Ended' &&
						run.stands.how === 'done' &&
						leftOutOf(run) === 0 &&
						!givenBy(run, kitOf(run.resource)))
			);
			const ids = seen.map(({ id }) => id);
			return [
				HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
					ToolMessage.ChangedPhone({ phone })
				),
				((exporting && isWorking(exporting)) || sending.length > 0) && warnBeforeClosing,
				...sending.map(({ id, parts }) =>
					Subscription.make('send', id, () =>
						Stream.fromEffect(
							Effect.tryPromise(() => import('../import/import-file.ts')).pipe(
								Effect.flatMap(({ sent }) => sent(id, parts)),
								Effect.ignore,
								Effect.as(ToolMessage.GaveRows({ id }))
							)
						)
					)
				),
				...opening.map(({ id, turn }) =>
					Subscription.make('open', `${id} ${turn}`, () =>
						Stream.unwrap(
							Effect.map(
								Effect.tryPromise(() => import('./open-result.ts')),
								({ openResult }) => openResult(id)
							)
						).pipe(
							Stream.catch(() => Stream.succeed(NO_ANSWER)),
							Stream.map((failure) => ToolMessage.Opened({ id, failure }))
						)
					)
				),
				exporting &&
					isWorking(exporting) &&
					Subscription.make('export', 'export', () =>
						Stream.unwrap(
							Effect.map(
								Effect.tryPromise(() => import('./export.ts')),
								({ exportedFrom }) => exportedFrom(kitOf(exporting.resource), exporting)
							)
						).pipe(
							Stream.catch(() => Stream.succeed(UNMADE)),
							Stream.map((step) => ToolMessage.Wrote({ step }))
						)
					),
				ids.length > 0 &&
					Subscription.make('saw', ids.join(' '), () => Stream.succeed(ToolMessage.Saw({ ids })))
			];
		},
		view: (h, { phone, open, byItself, leaves, exporting, top, told, given, opening }) => {
			const { at, person, page, ended } = h.props;
			const runs = runsNow(h.props);
			const unread = new Set(unreadIn(h.props).map(({ id }) => id));
			const label = labelOf(
				exporting,
				runs,
				({ id }) => unread.has(id) || told.includes(id),
				kitOf
			);
			const { icon, color, long, short, waiting } = label;
			const isStarting = runs.some(({ stands }) => stands._tag === 'Working' && stands.total === 0);
			const name = [
				TITLE,
				...(long === '' ? [] : ['share' in icon && !isStarting ? `${long} done` : long]),
				...(waiting > 0 ? [`${number(waiting)} waiting`] : [])
			].join(', ');

			const trigger = Button(h, {
				variant: long === '' ? 'ghost' : 'outline',
				size: long === '' ? 'icon' : 'default',
				class: cn('tabular-nums aria-expanded:bg-muted max-md:h-10', long === '' && 'max-md:w-10'),
				onPress: ToolMessage.Pressed()
			})
				.key('trigger')
				.ref(Trigger)
				.attrs({
					'aria-label': name,
					title: long === '' ? TITLE : undefined,
					'aria-haspopup': 'dialog',
					'aria-expanded': `${open}`,
					'aria-controls': open ? PANEL : undefined
				})
				.children(
					'share' in icon ? ring(h, icon.share, 'size-4') : Icon(h, icon, color),
					long !== '' && h.span.class('max-md:hidden').children(long),
					short !== '' && h.span.class('md:hidden').children(short),
					waiting > 0 &&
						h.span
							.class('rounded-full bg-muted px-1.5 text-xs/5')
							.children(
								h.span.class('max-md:hidden').children(`${number(waiting)} waiting`),
								h.span.class('md:hidden').children(`+${number(waiting)}`)
							)
				);

			const isNew = (run: OwnRun) => !isOver(run) || unread.has(run.id) || top.includes(run.id);
			const listOf = (shown: readonly OwnRun[]) =>
				h.ol.children(
					shown.map((run) =>
						RunRow(h, {
							key: run.id,
							props: {
								run,
								at,
								person,
								opens: isNew(run) && leftOutOf(run) > 0,
								opening: opening.some(({ id, begun }) => id === run.id && !begun),
								staysSelected: ended.some(
									(each) =>
										each.id === run.id && each.page === page && each.again.length === leftOutOf(run)
								),
								arrives: arrivesFrom(h.props, given, run)
							},
							onEmit: {
								Repeated: (repeated) => ToolMessage.Repeated(repeated),
								Shown: (shown) => ToolMessage.Shown(shown),
								AskedForMany: (asked) => ToolMessage.AskedForMany(asked),
								AskedForFile: (asked) => ToolMessage.AskedForFile(asked)
							}
						})
					)
				);
			const [recent, earlier] = [runs.filter(isNew), runs.filter((run) => !isNew(run))];
			const contents = (
				title: View.Children<typeof ToolMessage.Type, never>,
				close: View.Children<typeof ToolMessage.Type, never>
			) => [
				h.div
					.class('flex shrink-0 items-center border-b py-2.5 pr-2.5 pl-4')
					.children(title, close),
				h.div
					.class(cn('min-h-0 flex-auto overflow-y-auto overscroll-contain', SCROLL_RING))
					.onMount(ScrollStop({ name: TITLE }))
					.children(
						exporting &&
							ExportRow(h, {
								key: 'export',
								props: { exporting },
								onEmit: {
									Canceled: () => ToolMessage.CanceledExport(),
									Closed: () => ToolMessage.ClosedExport()
								},
								fallback: () => h.div.class('h-29')
							}),
						recent.length > 0 && listOf(recent),
						recent.length > 0 &&
							earlier.length > 0 &&
							h.h3
								.class('border-t px-4 pt-3 text-xs font-medium text-muted-foreground')
								.children('Earlier'),
						earlier.length > 0 && listOf(earlier)
					),
				runs.length > 0 &&
					h.p
						.class('shrink-0 border-t bg-muted/50 px-4 py-2.5 text-xs text-muted-foreground')
						.children(
							`Only you see them. ${exporting ? 'An action' : 'Each one'} will stay for 7 days.`
						)
			];
			const heading = h.h2.class('flex-1 text-base font-medium');
			const props = {
				open,
				id: PANEL,
				modal: false,
				initialFocus: !byItself,
				finalFocus: !leaves
			};
			const settled = { RequestedOpen: () => undefined, Settled: () => ToolMessage.Settled() };
			const panel =
				phone === null
					? false
					: phone
						? Drawer(h, {
								key: 'sheet',
								props,
								onEmit: {
									...settled,
									RequestedClose: () => ToolMessage.Closed(),
									Snapped: () => undefined
								},
								view: (drawer) =>
									DrawerContent(h, drawer).children(
										DrawerHandle(h),
										contents(
											[drawer.title(heading).children(TITLE)],
											[
												Button(h, { ...CLOSE, element: drawer.close(h.button) })
													.attr('aria-label', 'Close')
													.children(Icon(h, XIcon))
											]
										)
									)
							})
						: Popover(h, {
								key: 'panel',
								props: { ...props, align: 'end', sideOffset: 8 },
								onEmit: {
									...settled,
									RequestedClose: ({ reason }) =>
										reason === 'outside-press' || reason === 'focus-out'
											? undefined
											: ToolMessage.Closed()
								},
								view: (popover) =>
									PopoverContent(h, popover, {
										class: 'w-110 overflow-hidden rounded-xl'
									}).children(
										contents(
											[popover.title(heading).children(TITLE)],
											[
												Button(h, { ...CLOSE, element: popover.close(h.button) })
													.attr('aria-label', 'Close')
													.children(Icon(h, XIcon))
											]
										)
									)
							});
			return h.div.class('contents').children(
				RunNews(h, { key: 'news', props: { runs: h.props.runs && runs } }),
				h.p
					.key('export-news')
					.class('sr-only')
					.attr('role', 'status')
					.children(
						phone !== null && exporting && newsOfExport(exporting, kitOf(exporting.resource))
					),
				(runs.length > 0 || exporting !== null) && [trigger, panel]
			);
		}
	});
};
