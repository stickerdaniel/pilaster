import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	buttonClass,
	ChevronDownIcon,
	ChevronRightIcon,
	CircleAlertIcon,
	CircleCheckIcon,
	CircleStopIcon,
	ClockIcon,
	cn,
	DownloadIcon,
	Icon,
	Progress,
	Skeleton
} from '#repo/components/internal';
import { OwnRun, type RunAnswer, type RunLeftOut } from '#repo/core/internal';
import { timeOrDay } from '#repo/fields/internal';
import { FocusIfLost } from '../focus.ts';
import { CancelRun, ReadAnswer, RepeatRun, StartAnswer } from '../resource/panel-queries.ts';
import { Attempt } from '../resource/resource-queries.ts';
import type { Kit } from './kit.ts';
import { openResult, readResult, Result, resultOf } from './run-result.ts';
import {
	againText,
	answerOfRun,
	givenBy,
	isImport,
	isOver,
	leftOutOf,
	newsOf,
	progressOf,
	savesOf,
	reasonOf,
	timeLeft,
	titleOfRun,
	turnsOf
} from './run-texts.ts';
import { Many, Named } from './selection.ts';

type KitOf = (resource: string) => Kit | undefined;

export const RunEventFields = {
	Repeated: {
		id: Schema.String,
		resource: Schema.String,
		action: Schema.String,
		ids: Schema.Array(Schema.String),
		after: Schema.String
	},
	Shown: {
		id: Schema.String,
		resource: Schema.String,
		records: Schema.Array(Named)
	},
	AskedForMany: { resource: Schema.String, action: Schema.String, many: Many }
};

const RunEvents = UiSchema.TaggedEnum(RunEventFields);

const RowMessage = UiSchema.TaggedEnum({
	ToggledReasons: {},
	PressedCancel: {},
	AnsweredCancel: { answered: Schema.Boolean },
	Followed: { ended: Schema.Boolean },
	PressedAgain: { ids: Schema.Array(Schema.String) },
	AnsweredAgain: { ids: Schema.Array(Schema.String), answer: StartAnswer },
	PressedShow: {},
	PressedSave: {},
	AnsweredSave: { answer: Schema.Literals(['saved', 'unanswered', 'right']) },
	PressedBack: { action: Schema.String, many: Many },
	AskedAgain: {},
	ReadResult: { result: Result },
	PressedOpen: {},
	AnsweredOpen: { result: Result, isOpen: Schema.Boolean }
});

const Pace = Schema.Struct({ at: Schema.Number, settled: Schema.Int });

const BUTTON = 'max-md:h-10';
const TROUBLES = {
	unanswered: 'The server gives no answer. You can press the button again, it will count once.',
	uncanceled: 'The server gives no answer. Press the button again.',
	refused: 'The server does not start this again.',
	unopened: 'The file could not be opened. Press the button again.',
	denied: 'You do not have the right to do this.'
};

const Input = Schema.Struct({ file: Schema.String });
const fileIn = (answer: RunAnswer | undefined) =>
	Option.getOrUndefined(Schema.decodeUnknownOption(Input)(answer?.input))?.file;

const Arrives = Schema.NullOr(Schema.Literals(['here', 'elsewhere']));

const paceIn = ({ stands }: OwnRun, at: number) =>
	stands._tag === 'Working' && stands.done > 0 ? { at, settled: stands.done } : null;

const triedAgain = ({ leftOut, again }: RunAnswer) => {
	const countOf = (outcomes: ReadonlyArray<RunLeftOut['outcome']>) =>
		leftOut.reduce((sum, { outcome, count }) => sum + (outcomes.includes(outcome) ? count : 0), 0);
	const left = countOf(['left']);
	return {
		left: { ids: again.slice(0, left), of: left },
		others: { ids: again.slice(left), of: countOf(['refused', 'notNow', 'failed']) }
	};
};

const hasResult = ({ stands }: OwnRun) => stands._tag === 'Ended' && stands.how === 'done';

export const ring = <Msg>(h: Html.H<Msg>, share: number, className: string) =>
	h.svg
		.class(cn('-rotate-90', className))
		.attrs({
			viewBox: '0 0 16 16',
			fill: 'none',
			'stroke-width': '2.5',
			'aria-hidden': 'true'
		})
		.children(
			h.el('circle').attrs({
				class: 'stroke-muted-foreground/30',
				cx: '8',
				cy: '8',
				r: '6.5'
			}),
			h.el('circle').attrs({
				class: 'stroke-primary',
				cx: '8',
				cy: '8',
				r: '6.5',
				pathLength: '100',
				'stroke-dasharray': `${share} 100`
			})
		);

const markOf = <Msg>(h: Html.H<Msg>, run: OwnRun) => {
	const { stands } = run;
	const place = cn(
		'absolute left-4 size-4',
		stands._tag === 'Working' ? 'top-4 max-md:top-5' : 'top-3.5'
	);
	if (stands._tag === 'Waiting') return Icon(h, ClockIcon, place);
	if (stands._tag === 'Working')
		return ring(h, Math.round((stands.done / Math.max(stands.total, 1)) * 100), place);
	if (stands.how === 'canceled') return Icon(h, CircleStopIcon, place);
	if (stands.how === 'stopped' || stands.how === 'refused')
		return Icon(h, CircleStopIcon, cn(place, 'text-warning'));
	return stands.how === 'done' && leftOutOf(run) === 0
		? Icon(h, CircleCheckIcon, cn(place, 'text-success'))
		: Icon(h, CircleAlertIcon, cn(place, 'text-warning'));
};

export const runRowOf = (kitOf: KitOf) => {
	const Title = Html.ref('RunTitle', 'h3');

	return Html.component({
		name: 'RunRow',
		props: Schema.Struct({
			run: OwnRun,
			at: Schema.Number,
			person: Schema.String,
			opens: Schema.Boolean,
			staysSelected: Schema.Boolean,
			arrives: Arrives
		}),
		model: Schema.Struct({
			open: Schema.Boolean,
			canceling: Schema.Boolean,
			pace: Schema.NullOr(Pace),
			sending: Schema.Boolean,
			attempt: Schema.NullOr(Attempt),
			repeated: Schema.Boolean,
			saving: Schema.Boolean,
			result: Schema.NullOr(Result),
			opens: Schema.Int,
			trouble: Schema.NullOr(
				Schema.Literals(['unanswered', 'uncanceled', 'unopened', 'refused', 'denied'])
			)
		}),
		message: RowMessage,
		events: RunEvents,
		restore: false,
		queries: {
			answer: {
				query: ReadAnswer,
				args: ({ props: { run }, model: { open } }) =>
					isImport(run) ||
					(open && leftOutOf(run) > 0) ||
					(run.stands._tag === 'Ended' && run.stands.how === 'canceled' && run.left > 0)
						? { id: run.id }
						: undefined
			}
		}
	}).make({
		init: ({ props: { run, at, opens } }) => ({
			open: opens,
			canceling: false,
			pace: paceIn(run, at),
			sending: false,
			attempt: null,
			repeated: false,
			saving: false,
			result: null,
			opens: 0,
			trouble: null
		}),
		onPropsChange: ({ run }, previous) =>
			RowMessage.Followed({ ended: isOver(run) && !isOver(previous.run) }),
		update: {
			ToggledReasons: ($) => $.evolve({ open: (open) => !open }),
			PressedCancel: ($) =>
				$.set({ ...$.model, canceling: true, trouble: null }).run(
					CancelRun.make({ id: $.props.run.id }).pipe(
						Command.map(({ answered }) => RowMessage.AnsweredCancel({ answered }))
					)
				),
			AnsweredCancel: ($, { answered }) =>
				answered || isOver($.props.run)
					? $.model
					: $.set({ ...$.model, canceling: false, trouble: 'uncanceled' as const }),
			Followed: ($, { ended }) => {
				const { run, at } = $.props;
				const next = {
					...$.model,
					open: $.model.open || (ended && leftOutOf(run) > 0),
					pace: $.model.pace ?? paceIn(run, at)
				};
				if (!isOver(run) || !next.canceling) return next;
				return $.set({ ...next, canceling: false, trouble: null }).run(
					FocusIfLost.make({ ref: Title.at(run.id) }).pipe(Command.asNoop)
				);
			},
			PressedAgain: ($, { ids }) => {
				const answer = Option.getOrUndefined(AsyncResult.value($.queries.answer));
				if (!answer || $.model.sending) return $.model;
				const { resource, action } = $.props.run;
				const { input } = answer;
				const { attempt } = $.model;
				return $.set({ ...$.model, sending: true, trouble: null }).run(
					RepeatRun.make({ resource, action, ids, input, attempt }).pipe(
						Command.map((answer) => RowMessage.AnsweredAgain({ ids, answer }))
					)
				);
			},
			AnsweredAgain: ($, { ids, answer }) => {
				const { run } = $.props;
				const idle = { ...$.model, sending: false, attempt: null };
				return StartAnswer.match(answer, {
					Started: ({ id }) =>
						$.set({ ...idle, repeated: true })
							.run(FocusIfLost.make({ ref: Title.at(run.id) }).pipe(Command.asNoop))
							.emit(
								RunEvents.Repeated({
									id,
									resource: run.resource,
									action: run.action,
									ids,
									after: run.id
								})
							),
					Refused: () => $.set({ ...idle, trouble: 'refused' as const }),
					Invalid: () => $.set({ ...idle, trouble: 'refused' as const }),
					Denied: () => $.set({ ...idle, trouble: 'denied' as const }),
					Unanswered: ({ attempt }) => $.set({ ...idle, attempt, trouble: 'unanswered' as const })
				});
			},
			PressedShow: ($) => {
				const answer = Option.getOrUndefined(AsyncResult.value($.queries.answer));
				if (!answer) return $.model;
				const titles = new Map(
					answer.leftOut.flatMap(({ records }) => records.map(({ id, title }) => [id, title]))
				);
				const records = answer.again.map((id) => ({ id, title: titles.get(id) ?? id }));
				const { id, resource } = $.props.run;
				return $.emit(RunEvents.Shown({ id, resource, records }));
			},
			PressedSave: ($) => $.set({ ...$.model, saving: true, trouble: null }),
			AnsweredSave: ($, { answer }) => {
				const trouble = { saved: null, unanswered: 'uncanceled', right: 'denied' } as const;
				return $.set({ ...$.model, saving: false, trouble: trouble[answer] });
			},
			PressedBack: ($, { action, many }) =>
				$.emit(RunEvents.AskedForMany({ resource: $.props.run.resource, action, many })),
			AskedAgain: ($) => $.set({ ...$.model, result: null }),
			ReadResult: ($, { result }) => $.set({ ...$.model, result }),
			PressedOpen: ($) => $.set({ ...$.model, opens: $.model.opens + 1, trouble: null }),
			AnsweredOpen: ($, { result, isOpen }) => {
				const next = { ...$.model, opens: 0 };
				if (result._tag === 'Unread') return $.set({ ...next, trouble: 'uncanceled' as const });
				return $.set({ ...next, result, trouble: isOpen ? null : ('unopened' as const) });
			}
		},
		subscriptions: ({ model: { saving, result, opens }, queries: { answer }, props: { run } }) => [
			result === null &&
				hasResult(run) &&
				givenBy(run, kitOf(run.resource)) !== undefined &&
				Subscription.make('result', run.id, () =>
					Stream.map(Stream.fromEffect(readResult(run.id)), (result) =>
						RowMessage.ReadResult({ result })
					)
				),
			opens > 0 &&
				Subscription.make('open', opens, () =>
					Stream.map(Stream.fromEffect(openResult(run.id)), (opened) =>
						RowMessage.AnsweredOpen(opened)
					)
				),
			saving &&
				Subscription.make('save', run.id, () =>
					Stream.fromEffect(
						Effect.tryPromise(() => import('../import/import-file.ts')).pipe(
							Effect.flatMap(({ saveLeft }) =>
								saveLeft(
									run.id,
									fileIn(Option.getOrUndefined(AsyncResult.value(answer))) ?? 'import'
								)
							),
							Effect.catch(() => Effect.succeed('unanswered' as const)),
							Effect.map((answer) => RowMessage.AnsweredSave({ answer }))
						)
					)
				)
		],
		view: (h, model) => {
			const { open, canceling, pace, sending, repeated, saving, trouble } = model;
			const { run, at, person, staysSelected, arrives } = h.props;
			const { stands } = run;
			const kit = kitOf(run.resource);
			const title = titleOfRun(run, kit);
			const gives = givenBy(run, kit);
			const leftOut = leftOutOf(run);
			const answer = Option.getOrUndefined(AsyncResult.value(h.queries.answer));
			const file = fileIn(answer);
			const staysHere =
				arrives === 'here'
					? `Keep this page open until ${file ?? 'the file'} has arrived.`
					: arrives === 'elsewhere'
						? `${file ?? 'The file'} is still on its way.`
						: isImport(run)
							? `${file ?? 'The file'} has arrived. You can close this page.`
							: 'It will go on when you leave this page.';
			const mayRepeat =
				!repeated && kit?.manyFor(person).some(({ actionName }) => actionName === run.action);
			const again = answer && triedAgain(answer);

			const small = (text: string, onPress: typeof RowMessage.Type, isBusy = false) =>
				Button(h, {
					variant: 'outline',
					size: 'sm',
					class: BUTTON,
					props: { disabled: isBusy, focusableWhenDisabled: true },
					onPress
				}).children(text);
			const cancel = (text: 'Stop' | 'Cancel') =>
				small(text, RowMessage.PressedCancel(), canceling).attr('aria-label', `${text}: ${title}`);
			const repeat = (
				verb: Parameters<typeof againText>[0],
				{ ids, of }: { readonly ids: readonly string[]; readonly of: number }
			) =>
				mayRepeat &&
				ids.length > 0 &&
				small(againText(verb, ids.length, of), RowMessage.PressedAgain({ ids }), sending);

			const heading = h.h3
				.ref(Title.at(run.id))
				.class('min-w-0 flex-1 rounded-sm font-medium wrap-anywhere outline-hidden')
				.attr('tabindex', '-1')
				.children(title);
			const notice =
				trouble !== null &&
				h.p
					.key('trouble')
					.class('mt-2 text-pretty text-destructive-text')
					.attr('role', 'alert')
					.children(TROUBLES[trouble]);
			const row = h.li
				.attr('data-slot', 'run')
				.class('relative border-t py-3 pr-4 pl-10.5 text-sm first:border-t-0');

			if (stands._tag === 'Waiting')
				return row.children(
					markOf(h, run),
					h.div
						.class('flex items-start justify-between gap-3')
						.children(
							h.div
								.class('min-w-0 flex-1')
								.children(
									heading,
									h.p.class('text-pretty text-muted-foreground').children(answerOfRun(run, kit)),
									arrives === 'here' &&
										h.p.key('stays').class('mt-1.5 text-pretty').children(staysHere)
								),
							cancel('Cancel')
						),
					notice
				);

			if (stands._tag === 'Working') {
				const text = progressOf(stands, gives);
				return row.children(
					markOf(h, run),
					h.div
						.class('-mt-1 mb-1.5 flex items-center justify-between gap-3')
						.children(heading, cancel('Stop')),
					Progress(h, { label: title, value: stands.done, max: Math.max(stands.total, 1), text }),
					h.p
						.class('mt-1.5 flex flex-wrap justify-between gap-x-3 tabular-nums')
						.children(
							h.span.children(`${text}${turnsOf(stands)}`),
							h.span
								.class('text-muted-foreground')
								.children(canceling ? 'Stopping' : timeLeft(stands, pace, at))
						),
					h.p.class('mt-1.5 text-pretty text-muted-foreground').children(staysHere),
					notice
				);
			}

			const nameOf = ({ id, title }: RunLeftOut['records'][number]) => {
				const name = h.span
					.class('truncate')
					.attr('lang', title === null ? undefined : kit?.langOf(title))
					.children(title ?? id);
				const line = 'flex h-9 items-center justify-between gap-2 pr-2 pl-3 max-md:h-10';
				return h.li
					.key(id)
					.class('border-t first:border-t-0')
					.children(
						kit?.mayOpen(person, 'record')
							? h.a
									.class(
										cn(
											line,
											'font-medium outline-hidden hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset'
										)
									)
									.attr('href', kit.recordHref(id))
									.children(
										name,
										Icon(h, ChevronRightIcon, 'size-4 shrink-0 text-muted-foreground')
									)
							: h.span.class(line).children(name)
					);
			};
			const reasons = () => {
				if (!answer) return Skeleton(h, { class: 'h-15 w-full' });
				if (isImport(run))
					return h.ul.class('overflow-hidden rounded-md border').children(
						answer.leftOut
							.filter(({ outcome }) => outcome !== 'left')
							.map((group, index) => {
								const { text, counts } = reasonOf(group, run, kit);
								return h.li
									.key(String(index))
									.class('flex gap-3 border-t px-3 py-2 first:border-t-0')
									.children(
										h.span.class('min-w-0 flex-1 text-pretty wrap-anywhere').children(text),
										!counts &&
											h.span
												.class('shrink-0 text-muted-foreground tabular-nums')
												.children(group.count.toLocaleString('en'))
									);
							})
					);
				return h.div.class('flex flex-col gap-4').children(
					answer.leftOut
						.filter(({ outcome }) => outcome !== 'left')
						.map((group, index) => {
							const { text, counts } = reasonOf(group, run, kit);
							const more = group.count - group.records.length;
							return h.section
								.key(String(index))
								.children(
									h.h4
										.class('flex gap-2')
										.children(
											h.span.class('min-w-0 flex-1 text-pretty wrap-anywhere').children(text),
											!counts &&
												h.span
													.class('shrink-0 text-muted-foreground tabular-nums')
													.children(group.count.toLocaleString('en'))
										),
									group.records.length > 0 &&
										h.ul
											.class('mt-1.5 overflow-hidden rounded-md border')
											.children(group.records.map(nameOf)),
									group.records.length > 0 &&
										more > 0 &&
										h.p
											.class('mt-1.5 text-muted-foreground')
											.children(`and ${more.toLocaleString('en')} more`)
								);
						})
				);
			};

			const importWays = () => {
				const isMissing = stands.reason?._tag === 'FileMissing';
				const made = answer?.made ?? 0;
				const back = kit?.manyFor(person).find(({ archives }) => archives);
				const mayBack = back !== undefined && made > 0;
				const mayImport = kit?.mayImport(person) === true;
				const saves = savesOf(run);
				if (!mayBack && (!mayImport || (saves === undefined && !isMissing))) return false;
				return h.div
					.key('ways')
					.class('mt-3 flex flex-wrap items-center gap-2')
					.children(
						mayImport &&
							isMissing &&
							h.a
								.key('again')
								.class(cn(buttonClass({ variant: 'outline', size: 'sm' }), BUTTON))
								.attr('href', `${kit?.listHref}/import`)
								.children('Choose it again'),
						mayImport &&
							saves !== undefined &&
							Button(h, {
								variant: 'outline',
								size: 'sm',
								class: BUTTON,
								props: { disabled: saving, focusableWhenDisabled: true },
								onPress: RowMessage.PressedSave()
							})
								.key('save')
								.children(Icon(h, DownloadIcon), saves),
						mayBack &&
							h.div
								.key('back')
								.class('flex flex-wrap items-center gap-x-3 gap-y-1')
								.children(
									small(
										'Take the import back',
										RowMessage.PressedBack({
											action: back.actionName,
											many: { count: made, names: [], chosen: { run: run.id } }
										})
									).attr('aria-describedby', `back-${run.id}`),
									h.span
										.id(`back-${run.id}`)
										.class('text-muted-foreground')
										.children(
											made === 1
												? `Will archive the new ${kit?.noun.one}.`
												: `Will archive the ${made.toLocaleString('en')} new ${kit?.noun.other}.`
										)
								)
					);
			};

			const isCanceled = stands.how === 'canceled';
			const act = isCanceled && run.left > 0 && again ? repeat('Continue with', again.left) : false;
			const toggle =
				leftOut > 0 &&
				Button(h, {
					variant: 'outline',
					size: 'sm',
					class: BUTTON,
					onPress: RowMessage.ToggledReasons()
				})
					.attr('aria-expanded', open ? 'true' : 'false')
					.children(
						`${open ? 'Hide' : 'Show'} ${leftOut.toLocaleString('en')} left out`,
						Icon(h, ChevronDownIcon, cn(open && 'rotate-180'))
					);
			const stays =
				staysSelected && leftOut > 0
					? ` ${leftOut === 1 ? 'It stays' : `The ${leftOut.toLocaleString('en')} stay`} selected in the list.`
					: '';
			return row.children(
				markOf(h, run),
				h.div
					.class('flex items-start justify-between gap-3')
					.children(
						heading,
						h.time
							.class('shrink-0 text-xs leading-5 text-muted-foreground tabular-nums')
							.attr('datetime', new Date(run.began).toISOString())
							.children(timeOrDay(run.began, at))
					),
				gives &&
					hasResult(run) &&
					resultOf(h, model.result, {
						title,
						onOpen: RowMessage.PressedOpen(),
						onRead: RowMessage.AskedAgain()
					}),
				!(gives && hasResult(run)) &&
					h.div
						.class('mt-0.5 flex flex-wrap items-start justify-end gap-x-3 gap-y-2')
						.children(
							h.p
								.class('min-w-36 flex-1 text-pretty text-muted-foreground')
								.children(
									`${answerOfRun(run, kit)}${stays}${isImport(run) && file ? ` From ${file}.` : ''}`
								),
							(act || toggle) &&
								h.div.class('flex flex-wrap justify-end gap-2').children(act, toggle)
						),
				open &&
					leftOut > 0 &&
					h.div
						.key('reasons')
						.class('mt-4 flex flex-col gap-4')
						.children(
							reasons(),
							again &&
								again.others.ids.length > 0 &&
								h.div
									.class('flex flex-wrap gap-2')
									.children(
										repeat('Try', again.others),
										kit?.mayOpen(person, 'list') && small('Show in list', RowMessage.PressedShow())
									)
						),
				isImport(run) && importWays(),
				notice
			);
		}
	});
};

const NewsMessage = UiSchema.TaggedEnum({ Followed: {} });
const NewsProps = Schema.Struct({ runs: Schema.NullOr(Schema.Array(OwnRun)) });

const seenIn = ({ runs }: typeof NewsProps.Type) =>
	runs && runs.map((run) => ({ id: run.id, over: isOver(run) }));

export const runNewsOf = (kitOf: KitOf) =>
	Html.component({
		name: 'RunNews',
		props: NewsProps,
		model: Schema.Struct({
			seen: Schema.NullOr(Schema.Array(Schema.Struct({ id: Schema.String, over: Schema.Boolean }))),
			text: Schema.String
		}),
		message: NewsMessage,
		restore: false
	}).make({
		init: ({ props }) => ({ seen: seenIn(props), text: '' }),
		onPropsChange: () => NewsMessage.Followed(),
		update: {
			Followed: ($) => {
				const { seen, text } = $.model;
				const { runs } = $.props;
				if (!runs) return $.model;
				const before = seen && new Map(seen.map(({ id, over }) => [id, over]));
				const news = newsOf(before, runs, kitOf);
				return { seen: seenIn($.props), text: news.length > 0 ? news.join(' ') : text };
			}
		},
		view: (h, { text }) => h.p.class('sr-only').attr('role', 'status').children(text)
	});
