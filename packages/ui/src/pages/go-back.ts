import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Subscription, UiSchema, type Component, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	ArchiveIcon,
	Button,
	Checkbox,
	CircleAlertIcon,
	clashChoices,
	cn,
	Icon,
	MarkedClash,
	noteOf,
	PencilIcon,
	successToast,
	TickBox,
	ToastProvider
} from '#repo/components/internal';
import { mergedInto, Stay } from '#repo/core/internal';
import { clockTime, isSameDay, pastDay, pastTime, type ReadChoices } from '#repo/fields/internal';
import { lateAnswer } from '../action/late-answer.ts';
import { Run } from '../action/run.ts';
import { Surface } from '../action/surface.ts';
import { SAVED } from '../cells/cells.ts';
import { FocusFirstClash, FocusInput } from '../focus.ts';
import { Attempt, refusalIn } from '../resource/resource-queries.ts';
import { ARCHIVED } from './archive.ts';
import {
	isInline,
	lineAt,
	linesIn,
	mayCorrect,
	planOf,
	staysIn,
	typedAfter,
	wordsOn,
	type Held,
	type Past,
	type Plan,
	type ShownLine,
	type Told,
	type Trouble
} from './go-back-lines.ts';
import { AnyRow, Before, labelsOf, plainRow, valuesOf, type Kit } from './kit.ts';
import { NO_RIGHT, NOT_ACCEPTED, refusalOn } from './refusals.ts';
import { knownIn, readSince, revisionIn, SavedChange, sentFrom } from './saved.ts';

const Texts = Schema.Record(Schema.String, Schema.String);
const Names = Schema.Array(Schema.String);

const GoBackProps = Schema.Struct({
	id: Schema.String,
	past: Schema.Int,
	at: Schema.Number,
	turn: Schema.Int,
	row: AnyRow,
	person: Schema.String
});

const GoBackEvents = UiSchema.TaggedEnum({
	Arrived: {},
	Saved: { change: SavedChange, before: Before },
	Closed: {}
});

const Earlier = Schema.Struct({
	values: Schema.Record(Schema.String, Schema.Unknown),
	labels: Texts,
	stays: Schema.Array(Stay)
}) as unknown as Schema.Codec<Past, unknown>;

const GoBackModel = Schema.Struct({
	open: Schema.Boolean,
	opened: Schema.NullOr(
		Schema.Struct({
			first: AnyRow,
			row: AnyRow,
			newest: AnyRow,
			former: AnyRow,
			past: Earlier
		})
	),
	isLost: Schema.Boolean,
	out: Names,
	drafts: Texts,
	labels: Texts,
	picks: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Boolean)),
	corrected: Names,
	troubles: Schema.Array(
		Schema.Struct({
			line: Schema.NullOr(Schema.String),
			message: Schema.String,
			isClash: Schema.Boolean
		})
	),
	attempt: Schema.NullOr(Attempt),
	late: Schema.Boolean,
	saved: Schema.Boolean,
	run: Run
});
type GoBackModel = typeof GoBackModel.Type;

const START: GoBackModel = {
	open: false,
	opened: null,
	isLost: false,
	out: [],
	drafts: {},
	labels: {},
	picks: {},
	corrected: [],
	troubles: [],
	attempt: null,
	late: false,
	saved: false,
	run: Run.Idle()
};

const ROW =
	'relative grid grid-cols-[34px_minmax(0,86fr)_minmax(0,94fr)_minmax(0,106fr)_36px] items-start border-t py-2.5 md:grid-cols-[38px_minmax(0,122fr)_minmax(0,128fr)_minmax(0,150fr)_38px]';
const VALUE = 'min-w-0 pr-2 whitespace-pre-line wrap-anywhere';
const LINK =
	'relative rounded-sm font-medium underline decoration-foreground/25 underline-offset-4 outline-hidden after:absolute after:-inset-x-1.5 after:-inset-y-2.5 hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

const without = (names: readonly string[], id: string) => names.filter((each) => each !== id);

const textsWithout = (texts: Readonly<Record<string, string>>, id: string) =>
	Object.fromEntries(Object.entries(texts).filter(([each]) => each !== id));

const refusedIn = ({ troubles }: Pick<GoBackModel, 'troubles'>) =>
	troubles.flatMap(({ line, isClash }) => (line === null || isClash ? [] : [line]));

const isDirty = (plan: Plan) => plan.lines.some(({ isFixed }) => isFixed);

export const goBackOf = (kit: Kit) => {
	const { resource, queries } = kit;
	const { resourceName } = resource;
	const { Answer } = queries;
	const Lines = Html.ref(`${resourceName}Lines`, 'div');

	const GoBackMessage = UiSchema.TaggedEnum({
		Arrived: {},
		FollowedRow: {},
		Ticked: { line: Schema.String },
		TickedAll: {},
		PickedPart: { line: Schema.String, part: Schema.String },
		Corrected: { line: Schema.String, input: Schema.String },
		Typed: { line: Schema.String, draft: Schema.String, label: Schema.String },
		TookBack: { line: Schema.String, input: Schema.String },
		KeptMine: { line: Schema.String, box: Schema.String },
		TookTheirs: { line: Schema.String, box: Schema.String },
		HeldBack: {},
		Submitted: {},
		Answered: { answer: Answer },
		WaitedForAnswer: { late: Schema.Boolean },
		WaitedForValues: {},
		Closed: { leaving: Schema.Boolean },
		Settled: {}
	});
	type GoBackMessage = typeof GoBackMessage.Type;
	type H = Html.H<GoBackMessage>;
	type Contents = View.Children<GoBackMessage, ReadChoices>;
	type Step = Component.Update<
		GoBackModel,
		GoBackMessage,
		typeof GoBackEvents.Type,
		typeof GoBackProps.Type,
		{ readonly found: Component.QueryOne<typeof queries.ReadEarlier> }
	>;

	const planIn = (person: string, held: Held, model: GoBackModel) =>
		planOf(kit, person, linesIn(kit, held), held, model);

	const revisionOf = ({ record }: AnyRow) =>
		Number(valuesOf(record)[revisionIn(resource, record) ?? '']);

	const withNewest = ({ model, props: { person, row } }: Step): GoBackModel => {
		const { opened } = model;
		if (!opened || revisionOf(row) < revisionOf(opened.newest)) return model;
		const typed = typedAfter(planIn(person, opened, model), model, opened, row);
		const former = readSince(resource, opened.former, row);
		return { ...model, ...typed, opened: { ...opened, newest: row, former } };
	};

	const touched = ($: Step, line: string): GoBackModel => {
		const model = withNewest($);
		return {
			...model,
			out: without(model.out, line),
			troubles: model.troubles.filter((trouble) => trouble.line !== null && trouble.line !== line),
			attempt: null,
			run: Run.Idle()
		};
	};

	const saidNo = (model: GoBackModel, person: string, reason: string): GoBackModel => ({
		...model,
		run: Run.Refused({
			title: `${model.opened ? kit.titleOf(model.opened.newest, person) : kit.one} was not saved`,
			reason
		})
	});

	const refused = ($: Step, model: GoBackModel, troubles: readonly Trouble[]) => {
		const wrong = refusedIn({ troubles });
		return $.set({
			...model,
			troubles,
			out: [...new Set([...model.out, ...wrong])],
			corrected: [...new Set([...model.corrected, ...wrong])],
			run: Run.Idle()
		}).run(FocusFirstClash.make({ ref: Lines }).pipe(Command.asNoop));
	};

	const submit = ($: Step) => {
		const { model, props } = $;
		const { opened } = model;
		if (!opened) return $.set(model);
		const plan = planIn(props.person, opened, model);
		if (plan.back.length === 0) return $.set(model);
		const troubles = plan.troubles();
		if (troubles.length > 0) return refused($, model, troubles);
		return $.set({ ...model, troubles: [], late: false, run: Run.Sending() }).run(
			queries.RunAction.make({
				action: plan.action.actionName,
				record: { ...sentFrom(resource, opened.row, plan.back), ...plan.stored },
				typed: plan.typed(),
				attempt: model.attempt,
				form: `go back ${props.id}`
			}).pipe(Command.map((answer) => GoBackMessage.Answered({ answer })))
		);
	};

	const saved = (
		$: Step,
		{ former, newest }: Held & { readonly former: AnyRow },
		{ action, labels, stored }: Plan,
		{ reply, at, sent }: Extract<typeof Answer.Type, { readonly _tag: 'Saved' }>
	) => {
		const { id, person } = $.props;
		const reported = action.saves?.(reply as never, sent as never) ?? null;
		const record = { ...action.sets, ...reported };
		const known = valuesOf(newest.record);
		const now = { ...known, ...mergedInto(resource.schema.fields, known, record) };
		const title = kit.titleOf(
			{
				...newest,
				record: now as AnyRow['record'],
				labels: { ...labelsOf(newest), ...labels } as AnyRow['labels']
			},
			person
		);
		return $.set({ ...$.model, saved: true, open: false, run: Run.Idle() })
			.send(
				ToastProvider,
				successToast(String(SAVED), `${title} saved`, action.tells?.(reply as never))
			)
			.emit(
				GoBackEvents.Saved({
					change: { resource: resourceName, id, at, record, labels },
					before: {
						row: knownIn({ ...former, record: { ...former.record, ...stored } }, former),
						changed: action.changed?.(reply as never) ?? [],
						says: `${title} saved`
					}
				})
			);
	};

	const answered = ($: Step, answer: typeof Answer.Type) => {
		const { model, props } = $;
		const { opened } = model;
		if (!opened) return $.set(model);
		const { person } = props;
		const lines = linesIn(kit, opened);
		const plan = planIn(person, opened, model);
		const no = (reason: string) => $.set(saidNo(model, person, reason));
		return Answer.match(answer, {
			Saved: (answer) => saved($, opened, plan, answer),
			Refused: ({ rejection, labels }) => {
				const { row, newest } = opened;
				const {
					refused: refusal,
					current,
					after,
					told
				} = refusalOn(
					kit,
					plan.action,
					{
						person,
						row,
						newest,
						open: plan.open,
						typed: { drafts: plan.drafts, labels: plan.labels }
					},
					{ rejection, labels }
				);
				const troubles = told.map(({ at, by, message }): Trouble => {
					const line = lineAt(
						lines.filter(({ id }) => plan.back.includes(id)),
						at
					);
					return { line, message, isClash: line !== null && (by !== undefined || after !== null) };
				});
				const reasons = told.map(({ message }) => message).join(' ');
				const isPlaced = troubles.every(({ line }) => line !== null);
				const mayRepair = plan.action.refusals[refusal._tag]?.at !== undefined;
				if (troubles.length === 0 || (!isPlaced && (current !== undefined || !mayRepair)))
					return no(reasons);
				const merged = after && {
					...after,
					labels: { ...labelsOf(newest), ...labels } as AnyRow['labels']
				};
				if (!merged) return refused($, { ...model, attempt: null }, troubles);
				const typed = typedAfter(plan, model, opened, merged);
				const former = readSince(resource, knownIn(merged, { record: current ?? {} }), newest);
				const next = { ...opened, row: merged, newest: merged, former };
				return refused($, { ...model, ...typed, opened: next, attempt: null }, troubles);
			},
			Invalid: ({ inputs }) => {
				const troubles = inputs.map(({ input, message }): Trouble => {
					const line = lineAt(lines, [input]);
					const invalid = lines.find(({ id }) => id === line)?.field.invalid ?? NOT_ACCEPTED;
					return { line, message: message ?? invalid, isClash: false };
				});
				return troubles.some(({ line }) => line !== null)
					? refused($, { ...model, attempt: null }, troubles)
					: no(NOT_ACCEPTED);
			},
			Denied: () => no(NO_RIGHT),
			Unanswered: ({ attempt }) => $.set({ ...model, attempt, run: Run.Unanswered() })
		});
	};

	const boxOf = (
		h: H,
		options: {
			readonly key: string;
			readonly id?: string;
			readonly label: string;
			readonly closed: boolean;
		},
		state: 'ticked' | 'some' | 'none',
		message: GoBackMessage
	) =>
		h.div
			.class('flex h-5 items-center pl-2.5')
			.children(TickBox(h, { ...options, state, onKey: () => undefined, onPress: () => message }));

	const toldBeside = (h: H, told: readonly Told[], isWide: boolean) =>
		h.div
			.class(cn('flex min-w-0 gap-2 pr-2.5', isWide ? 'col-[3/-1]' : 'mt-2'))
			.children(
				Icon(h, ArchiveIcon, 'mt-0.5 size-4 shrink-0 text-warning-text'),
				h.div
					.class('min-w-0 text-pretty wrap-anywhere')
					.children(
						told.map(({ before, name, after }, index) =>
							h.p
								.key(`${index}`)
								.children(before, name !== '' && h.span.class('font-medium').children(name), after)
						)
					)
			);

	const partsIn = (h: H, line: ShownLine, busy: boolean) =>
		h.div.class('-my-1 flex flex-col max-md:-my-2').children(
			line.parts.map(({ id, name }, index) =>
				h.div.key(id).children(
					Checkbox(h, {
						...(index === 0 && { id: h.id(line.id) }),
						label: name,
						class: 'min-h-7 w-full font-normal max-md:min-h-10',
						checked: line.picked.includes(id),
						readonly: busy,
						onToggle: () => GoBackMessage.PickedPart({ line: line.id, part: id })
					})
				)
			)
		);

	const inputOf = (
		h: H,
		line: ShownLine,
		plan: Plan,
		busy: boolean,
		isWrong: boolean,
		form: string
	) =>
		line.entry?.field.input(h, {
			id: h.id(line.id),
			form,
			drafts: { ...plan.drafts, [line.id]: line.draft },
			label: line.label,
			optional: line.entry.optional,
			bare: true,
			busy,
			invalid: isWrong,
			onChange: (draft, label = '') => GoBackMessage.Typed({ line: line.id, draft, label })
		});

	const rowOf = (
		h: H,
		line: ShownLine,
		{
			plan,
			model,
			day,
			told
		}: {
			readonly plan: Plan;
			readonly model: GoBackModel;
			readonly day: string;
			readonly told: readonly Told[];
		}
	) => {
		const { id, title, today, earlier, isTicked, isClosed, isSame, isFixed, entry } = line;
		const busy = model.run._tag === 'Sending';
		const isHeld = isClosed || isSame || busy;
		const box = h.id(`${id} box`);
		const trouble = model.troubles.find((each) => each.line === id);
		const isWrong = trouble !== undefined && !trouble.isClash;
		const isOpened = model.corrected.includes(id) && mayCorrect(line);
		const isTyped = isOpened && entry !== undefined;
		const isBeside = isTyped && isInline(line);
		const isBelow = isTyped && !isBeside;
		const note = h.id(`${id} note`);
		const input = isTyped && inputOf(h, line, plan, busy, isWrong, h.id('lines'));
		const field =
			input &&
			h.div
				.class(
					cn(
						'min-w-0 [&_[data-slot=input]]:bg-background',
						isBeside ? '-my-2 -ml-[11px]' : 'col-[2/-1] mt-2.5 pr-2.5'
					)
				)
				.on(
					'keydown',
					({ key, composing }) => {
						if (composing || !isBeside) return undefined;
						if (key === 'Enter' && isWrong) return GoBackMessage.HeldBack();
						return key === 'Escape' && isFixed
							? GoBackMessage.TookBack({ line: id, input: h.id(id) })
							: undefined;
					},
					{ preventDefault: true }
				)
				.children(input);
		const toggle = isHeld ? undefined : GoBackMessage.Ticked({ line: id });
		const isWas = isTyped && isFixed && !isWrong;
		const shown = (text: string) => text || h.span.class('text-muted-foreground').children('-');
		const now = h.div
			.key('now')
			.class(cn(VALUE, isTicked && 'text-muted-foreground'))
			.on('click', () => toggle)
			.children(h.span.class('sr-only').children('Today: '), shown(today));
		const beside = isBeside
			? field
			: isOpened && !entry
				? partsIn(h, line, busy)
				: [
						h.span.class('sr-only').children(`${day}: `),
						h.span
							.class(
								cn(
									(!isTicked || (isBelow && isFixed)) &&
										earlier !== '' &&
										'text-muted-foreground line-through'
								)
							)
							.children(shown(earlier))
					];
		return h.div
			.key(id)
			.class(cn(ROW, 'outline-hidden', isBeside && 'pt-4 pb-3.5'))
			.attrs({ role: 'group', 'aria-label': title })
			.attrs(trouble && (trouble.isClash || !isTyped) ? { 'data-clash': '', tabindex: '-1' } : {})
			.children(
				boxOf(
					h,
					{ key: `box ${id}`, id: box, label: title, closed: isHeld },
					isTicked ? 'ticked' : 'none',
					GoBackMessage.Ticked({ line: id })
				),
				h.div
					.key('name')
					.class('min-w-0 pr-2 text-pretty wrap-anywhere text-muted-foreground')
					.on('click', () => toggle)
					.children(title),
				now,
				h.div
					.key('then')
					.class(cn(VALUE, isOpened && !isBelow && 'col-span-2 pr-2.5 whitespace-normal'))
					.children(beside),
				!isOpened &&
					mayCorrect(line) &&
					Button(h, {
						variant: 'ghost',
						size: 'icon-sm',
						class:
							'relative -my-1 ml-0.5 size-7 text-muted-foreground after:absolute after:-inset-1.5 md:after:inset-0',
						props: { type: 'button', disabled: isClosed || busy },
						onPress: GoBackMessage.Corrected({ line: id, input: h.id(id) })
					})
						.key('pencil')
						.attr('aria-label', `Correct ${title.toLowerCase()}`)
						.children(Icon(h, PencilIcon, 'size-3.5')),
				isBelow && field,
				isWas &&
					h.p
						.key('was')
						.class(cn('pt-4 pr-2.5', isBeside ? 'col-[4/-1]' : 'col-[2/-1]'))
						.children(
							isBeside && [
								h.span.class('text-muted-foreground').children(`${day}: `),
								earlier || 'empty',
								' '
							],
							h.button
								.class(cn(LINK, isBeside && 'ml-1'))
								.attrs({
									type: 'button',
									'aria-label': `Use the value of ${day} for ${title.toLowerCase()}`
								})
								.on('click', () =>
									busy ? undefined : GoBackMessage.TookBack({ line: id, input: h.id(id) })
								)
								.children(isBeside ? 'Use it' : `Use the value of ${day}`)
						),
				trouble &&
					(trouble.isClash
						? h.div
								.key('clash')
								.class('col-[3/-1] pt-3 pr-2.5')
								.children(
									MarkedClash(
										h,
										{
											by: '',
											text: trouble.message,
											choices: busy
												? []
												: clashChoices(
														{ theirs: today, mine: entry ? line.typed || earlier : undefined },
														'Keep',
														{
															theirs: GoBackMessage.TookTheirs({ line: id, box }),
															mine: GoBackMessage.KeptMine({ line: id, box })
														},
														title.toLowerCase()
													)
										},
										{ id: note, tells: true }
									)
								)
						: h.p
								.key('reason')
								.id(entry ? noteOf(h.id(id)) : note)
								.class('col-[3/-1] pt-4 pr-2.5 text-pretty text-destructive-text')
								.attr('role', 'alert')
								.children(trouble.message)),
				told.length > 0 &&
					h.div
						.key('gone')
						.class('col-[3/-1]')
						.children(toldBeside(h, told, false))
			);
	};

	const bodyOf = (
		h: H,
		{
			model,
			held,
			plan
		}: { readonly model: GoBackModel; readonly held: Held; readonly plan: Plan },
		day: string
	): Contents => {
		const { gone, words } = staysIn(kit, held);
		const { lines } = plan;
		const ticked = lines.filter(({ isTicked }) => isTicked).length;
		const free = lines.filter(({ isSame }) => !isSame).length;
		const busy = model.run._tag === 'Sending';
		const above = model.troubles.filter(({ line }) => line === null);
		const toldOn = (owner: string) => gone.find((each) => each.owner === owner)?.told ?? [];
		const lastOf = (owner: string) => lines.findLast((line) => line.owner === owner);
		const alone = gone.filter(({ owner }) => !lastOf(owner));
		return [
			h.div
				.ref(Lines)
				.id(h.id('lines'))
				.class('flex flex-col gap-4')
				.children(
					above.length > 0 &&
						Alert(h, { variant: 'destructive' }).children(
							Icon(h, CircleAlertIcon),
							AlertTitle(h).children('Nothing changed yet'),
							AlertDescription(h).children(above.map(({ message }) => message).join(' '))
						),
					lines.length + alone.length > 0 &&
						h.div.class('overflow-clip rounded-md border').children(
							h.div
								.class(cn(ROW, 'items-center border-t-0 bg-muted py-2 font-medium max-md:py-2.5'))
								.children(
									lines.length > 1 &&
										boxOf(
											h,
											{ key: 'all', label: 'All values', closed: busy || free === 0 },
											ticked === 0 ? 'none' : ticked === free ? 'ticked' : 'some',
											GoBackMessage.TickedAll()
										),
									h.span.class('col-start-2').children('Field'),
									h.span.children('Today'),
									h.span.children(day)
								),
							lines.map((line) =>
								rowOf(h, line, {
									plan,
									model,
									day,
									told: lastOf(line.owner)?.id === line.id ? toldOn(line.owner) : []
								})
							),
							alone.map(({ owner, title, told }) =>
								h.div
									.key(`gone ${owner}`)
									.class(ROW)
									.attrs({ role: 'group', 'aria-label': title })
									.children(
										h.div
											.class('col-start-2 min-w-0 pr-2 wrap-anywhere text-muted-foreground')
											.children(title),
										toldBeside(h, told, true)
									)
							)
						),
					words !== '' && h.p.class('text-pretty').children(words)
				)
		];
	};

	return Html.component({
		name: `${resourceName}GoBack`,
		props: GoBackProps,
		model: GoBackModel,
		message: GoBackMessage,
		events: GoBackEvents,
		restore: false,
		queries: {
			found: {
				query: queries.ReadEarlier,
				args: ({ props: { id, past, turn } }) => ({ id, past, turn }),
				onChange: () => GoBackMessage.Arrived()
			}
		}
	}).make({
		init: () => START,
		onPropsChange: ({ row }, previous) =>
			row === previous.row ? undefined : GoBackMessage.FollowedRow(),
		update: {
			Arrived: ($) => {
				const { model } = $;
				const { found } = $.queries;
				if (model.opened || model.saved || AsyncResult.isInitial(found)) return model;
				const answer = AsyncResult.isSuccess(found) ? found.value : undefined;
				const past = answer?.past ?? null;
				const row = answer && plainRow(answer);
				const next = {
					...model,
					open: true,
					opened: row && past ? { first: row, row, newest: row, former: row, past } : null,
					isLost: answer !== undefined && past === null
				};
				return model.open ? $.set(next) : $.set(next).emit(GoBackEvents.Arrived());
			},
			FollowedRow: ($) => {
				const { run, saved } = $.model;
				return saved || run._tag !== 'Idle' ? $.model : withNewest($);
			},
			Ticked: ($, { line }) => {
				const { out } = $.model;
				const next = touched($, line);
				return out.includes(line) ? next : { ...next, out: [...out, line] };
			},
			TickedAll: ($) => {
				const model = withNewest($);
				const { opened, out } = model;
				if (!opened) return model;
				const ids = linesIn(kit, opened).map(({ id }) => id);
				const next = { ...model, troubles: [], attempt: null, run: Run.Idle() };
				return { ...next, out: out.length === 0 ? ids : [] };
			},
			PickedPart: ($, { line, part }) => {
				const { model, props } = $;
				const plan = model.opened && planIn(props.person, model.opened, model);
				const shown = plan?.lines.find(({ id }) => id === line);
				const next = touched($, line);
				const picks = { ...next.picks[line], [part]: !shown?.picked.includes(part) };
				return { ...next, picks: { ...next.picks, [line]: picks } };
			},
			Corrected: ($, { line, input }) =>
				$.evolve({ corrected: (corrected) => [...corrected, line] }).run(
					FocusInput.make({ ref: Lines, id: input }).pipe(Command.asNoop)
				),
			Typed: ($, { line, draft, label }) => {
				const next = touched($, line);
				return {
					...next,
					drafts: { ...next.drafts, [line]: draft },
					labels: { ...next.labels, [line]: label }
				};
			},
			TookBack: ($, { line, input }) => {
				const drafts = textsWithout($.model.drafts, line);
				const labels = textsWithout($.model.labels, line);
				return $.set({ ...touched($, line), drafts, labels }).run(
					FocusInput.make({ ref: Lines, id: input }).pipe(Command.asNoop)
				);
			},
			KeptMine: ($, { line, box }) =>
				$.set(touched($, line)).run(FocusInput.make({ ref: Lines, id: box }).pipe(Command.asNoop)),
			TookTheirs: ($, { line, box }) => {
				const next = touched($, line);
				return $.set({ ...next, out: [...next.out, line] }).run(
					FocusInput.make({ ref: Lines, id: box }).pipe(Command.asNoop)
				);
			},
			HeldBack: ($) => $.model,
			Submitted: ($) => submit($),
			Answered: ($, { answer }) => answered($, answer),
			WaitedForAnswer: ($, { late }) => $.evolve({ late: () => late }),
			WaitedForValues: ($) =>
				$.model.open ? $.model : $.set({ ...$.model, open: true }).emit(GoBackEvents.Arrived()),
			Closed: ($, { leaving }) => (leaving ? $.model : { ...$.model, open: false }),
			Settled: ($) => $.emit(GoBackEvents.Closed())
		},
		subscriptions: ({ model }) => [
			!model.open &&
				!model.opened &&
				Subscription.make('slow', [], () =>
					Stream.map(Stream.filter(lateAnswer, Boolean), () => GoBackMessage.WaitedForValues())
				),
			model.run._tag === 'Sending' &&
				Subscription.make('late', [], () =>
					Stream.map(lateAnswer, (late) => GoBackMessage.WaitedForAnswer({ late }))
				)
		],
		view: (h, model) => {
			const { at, person, row } = h.props;
			const { opened, isLost, run } = model;
			const now = Date.now();
			const day = isSameDay(at, now) ? clockTime(at) : pastDay(at, now);
			const plan = opened && planIn(person, opened, model);
			const isEmpty = plan !== null && plan.lines.length === 0;
			const isSame = plan !== null && plan.lines.every((line) => line.isSame);
			const { found } = h.queries;
			const refusal = refusalIn(found);
			const isArchived =
				AsyncResult.isSuccess(found) &&
				found.value !== null &&
				valuesOf(found.value.record)[ARCHIVED] === true;
			const name = kit.titleOf(opened?.newest ?? row, person);
			const text = () => {
				if (isLost)
					return isArchived
						? `${name} is archived. No value can come back.`
						: 'Nobody can bring this state back any more.';
				if (!plan && refusal)
					return refusal === 'Denied'
						? NO_RIGHT
						: `The server refuses to show this ${kit.noun.one}.`;
				if (!plan) return 'The values of that day have not arrived yet. They will appear here.';
				if (isEmpty) return `${name} will stay as it is. No value of that day can come back.`;
				if (isSame) return `${name} has these values already.`;
				return `${name} will get the ticked values back.`;
			};
			const count = plan?.back.length ?? 0;
			const refused = refusedIn(model).filter((id) => model.out.includes(id));
			const words = plan && !isEmpty ? wordsOn(plan, refused) : '';
			const hasTrouble = model.troubles.length > 0;
			return Surface(h, {
				props: {
					open: model.open,
					shape: 'dialog',
					docks: false,
					wide: false,
					framed: false,
					title: `Go back to ${pastTime(at, now)}?`,
					text: text(),
					answered: !plan || isEmpty,
					submit: `Bring back ${count} ${count === 1 ? 'value' : 'values'}`,
					keeps: false,
					dismiss: 'Cancel',
					danger: false,
					dirty: plan !== null && !model.saved && isDirty(plan),
					late: model.late,
					waits: false,
					holds: count === 0,
					startsAt: 'submit',
					roomy: true,
					nested: false,
					who: null,
					run
				},
				onEmit: {
					Placed: () => undefined,
					Asked: () => undefined,
					Submitted: () => GoBackMessage.Submitted(),
					Closed: ({ leaving }) => GoBackMessage.Closed({ leaving }),
					Released: () => undefined,
					Settled: () => GoBackMessage.Settled()
				},
				slots: {
					status: [],
					bar: [],
					copy: [],
					body: opened && plan ? bodyOf(h, { model, held: opened, plan }, day) : [],
					aside: [
						plan &&
							!isEmpty &&
							h.p
								.class(
									'min-w-0 text-pretty text-muted-foreground empty:hidden max-md:basis-full md:flex-[1_1_10rem]'
								)
								.attr('role', 'status')
								.children(
									hasTrouble &&
										h.span.class('font-medium text-foreground').children('Nothing changed yet.'),
									hasTrouble && words !== '' && ' ',
									words
								)
					]
				}
			});
		}
	});
};
