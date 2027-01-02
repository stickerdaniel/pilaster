import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Record from 'effect/Record';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import * as Stream from 'effect/Stream';
import { Command, Component, Subscription, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Badge,
	Anchor,
	anchorLabel,
	buttonClass,
	Checkbox,
	clashChoices,
	Destination,
	cn,
	CopyButton,
	endsToast,
	offersOpen,
	openToast,
	successToast,
	ToastProvider,
	lastingToast,
	undoToast,
	waitingToast
} from '#repo/components/internal';
import {
	chosenIn,
	dismissOfMany,
	grouped,
	hasCondition,
	idsIn,
	inLanguage,
	isInUse,
	mergedInto,
	Opens,
	pluralOf,
	sectionsOn,
	submitOf,
	submitOfMany,
	targetOf,
	titleOfMany,
	WhoIsHere,
	withArticle,
	type AnyAction,
	type Section
} from '#repo/core/internal';
import {
	fitted,
	NONE,
	UNTOLD,
	followersOf,
	isRefused as isRefusedRead,
	ReadChoices,
	valueAt,
	type Choices
} from '#repo/fields/internal';
import { lateAnswer } from '../action/late-answer.ts';
import { Run } from '../action/run.ts';
import { SAVED } from '../cells/cells.ts';
import { Downloads, DownloadsMessage } from '../files/downloads.ts';
import type { FormFiles } from '../files/late-files.ts';
import type { Adding } from './adding.ts';
import {
	FormUploads,
	MayStart,
	NO_UPLOADS,
	UploadState,
	type AsksSource,
	type Starts
} from '../files/uploads.ts';
import { NO_ANSWER_YET, Surface, UNANSWERED } from '../action/surface.ts';
import { warnBeforeClosing } from '../action/warn-before-closing.ts';
import { ArriveAtPlace, FocusFirstInput, FocusInput } from '../focus-in-form.ts';
import { StartAnswer, StartRun } from '../resource/panel-queries.ts';
import { Attempt } from '../resource/resource-queries.ts';
import type { copiedFrom as CopiedFrom } from './copied.ts';
import {
	accessIn,
	carriedOver,
	changedIn,
	draftsOf,
	entriesOf,
	isLine,
	lackingIn,
	languagesIn,
	lockedIn,
	mayComeIn,
	misfitsIn,
	nestedIn,
	openIn,
	ownerOf,
	problemsIn,
	sentIn,
	stillTold,
	suggestedIn,
	typedIn,
	valuesAt,
	wholeTitleOf,
	withoutRefused,
	type Drafts,
	type Entry,
	type LinesFor,
	type Problem
} from './entries.ts';
import type { Hangs } from './hanging.ts';
import { ruleOf } from './late-use.ts';
import {
	AnyRow,
	Before,
	doneWith,
	labelsOf,
	surfaceTitle,
	TypedAhead,
	valuesOf,
	type Kit,
	type Labels
} from './kit.ts';
import { FindPlace } from './find-place.ts';
import { MissingNote, RefusedNote } from './languages.ts';
import { lateSwitch, needsSwitch } from './late-languages.ts';
import { loadAdding } from './late-record.ts';
import { inLineGroups, LineGroup } from './line-group.ts';
import type { LinkPanel } from './link-panel.ts';
import { PlaceLinks } from './places.ts';
import { NO_RIGHT, NOT_ACCEPTED, refusalOn } from './refusals.ts';
import { knownIn, readSince } from './known.ts';
import { applySaved, SavedChange, sentFrom, type Nested, type News } from './saved.ts';
import { Many } from './selection.ts';

const Texts = Schema.Record(Schema.String, Schema.String);
const Names = Schema.Array(Schema.String);
const Held = Schema.Record(Schema.String, Schema.Unknown);

const FormProps = Schema.Struct({
	open: Schema.Boolean,
	turn: Schema.Int,
	tries: Schema.Int,
	action: Schema.NullOr(Schema.String),
	row: Schema.NullOr(AnyRow),
	many: Schema.NullOr(Many),
	who: Schema.NullOr(WhoIsHere),
	docks: Schema.Boolean,
	person: Schema.String,
	given: Schema.Record(Schema.String, Schema.Struct({ id: Schema.String, label: Schema.String })),
	copied: Schema.optional(AnyRow),
	typed: Schema.optional(TypedAhead),
	undoes: Schema.optional(Schema.Boolean),
	anchor: Schema.optional(Schema.String),
	nested: Schema.optional(Schema.Unknown as unknown as Schema.Codec<Nested, unknown>)
});
type FormProps = typeof FormProps.Type;

const Heard = { news: Schema.Unknown as unknown as Schema.Codec<News, unknown> };

const FormEvents = UiSchema.TaggedEnum({
	Placed: {},
	Typed: { typed: TypedAhead, leaves: Schema.Boolean },
	Saved: {
		change: Schema.NullOr(SavedChange),
		stays: Schema.Boolean,
		before: Schema.optional(Before),
		opens: Schema.optional(Opens)
	},
	Started: { id: Schema.String },
	Unanswered: {},
	Told: Heard,
	Weighed: { stands: Schema.String },
	Closed: {},
	Released: {},
	Settled: {}
});

const Draft = Schema.Struct({ input: Schema.String, draft: Schema.String, label: Schema.String });
type Draft = typeof Draft.Type;

const Answered = Schema.Struct({
	title: Schema.String,
	text: Schema.String,
	values: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })),
	link: Schema.NullOr(Schema.Struct({ title: Schema.String, ...Destination.fields }))
});

const FormModel = Schema.Struct({
	open: Schema.Boolean,
	seen: FormProps,
	round: Schema.Int,
	language: Schema.String,
	row: Schema.NullOr(AnyRow),
	newest: Schema.NullOr(AnyRow),
	former: Schema.NullOr(AnyRow),
	now: Schema.NullOr(Held),
	drafts: Texts,
	labels: Texts,
	base: Schema.Struct({ drafts: Texts, labels: Texts }),
	help: Texts,
	clipped: Names,
	notes: Schema.Record(Schema.String, Names),
	problems: Schema.Array(
		Schema.Struct({
			inputs: Names,
			keys: Schema.optional(Names),
			message: Schema.String,
			by: Schema.optional(Schema.String),
			missed: Schema.optional(Names)
		})
	),
	went: Schema.Struct({ turn: Schema.Int, key: Schema.NullOr(Schema.String) }),
	writable: Names,
	told: Names,
	suggested: Names,
	shown: Names,
	appeared: Names,
	waiting: Names,
	carried: Schema.Struct({ brought: Schema.Record(Schema.String, Held), awaited: Names }),
	counted: Schema.Struct({
		values: Held,
		brought: Schema.Record(Schema.String, Held)
	}),
	refits: Schema.Int,
	fallen: Schema.Record(Schema.String, Schema.Struct({ id: Schema.String, label: Schema.String })),
	submits: Schema.Boolean,
	stopped: Schema.Boolean,
	leftOut: Names,
	named: Schema.Boolean,
	again: Schema.Boolean,
	saved: Schema.Boolean,
	keeps: Schema.Boolean,
	kept: Schema.Boolean,
	attempt: Schema.NullOr(Attempt),
	files: FormUploads,
	answer: Schema.NullOr(Answered),
	late: Schema.Boolean,
	lasts: Schema.NullOr(Schema.String),
	adding: Schema.Unknown as unknown as Schema.Codec<Adding | null | undefined, unknown>,
	weighed: Schema.NullOr(Held),
	run: Run
});
type FormModel = typeof FormModel.Type;

const formOf = ({ seen, round }: FormModel) => `${seen.action} ${seen.turn} ${round}`;

const knownLabels = (labels: Labels) =>
	Object.fromEntries(
		Object.entries(labels).flatMap(([field, label]) =>
			label === undefined ? [] : [[field, label]]
		)
	);

const isSame = (one: AnyRow, other: AnyRow | null) =>
	Equal.equals(
		[one.record, one.withheld, one.locked, one.seenAt, one.secrets],
		[other?.record, other?.withheld, other?.locked, other?.seenAt, other?.secrets]
	);

const missedIn = (rejection: unknown, inputs: readonly string[]) =>
	chosenIn(rejection).flatMap(({ field, id, isRemoved }) =>
		isRemoved && inputs.includes(field) ? [id] : []
	);

const stillLocked = (row: AnyRow, { newest, leftOut }: Pick<FormModel, 'newest' | 'leftOut'>) =>
	row.locked || leftOut.length === 0
		? row
		: { ...row, locked: newest?.locked?.filter((id) => leftOut.includes(id)) };

const GROUP =
	'grid grid-cols-1 gap-x-7 gap-y-5 p-4 lg:p-6 xl:grid-cols-[13rem_minmax(0,1fr)] xl:gap-x-10';
const GROUP_TITLE = 'text-base/5 font-medium';
const GRID = 'grid grid-cols-1 gap-x-7 gap-y-6 xl:grid-cols-2';
const STACK = 'flex flex-col gap-6';

const NotInUse = <Msg>(h: Html.H<Msg>, text: string, used: boolean) =>
	h.div
		.class('grid text-xs text-pretty text-muted-foreground *:col-start-1 *:row-start-1 xl:text-sm')
		.children(
			h.p.class('invisible').children(text),
			h.p.attr('role', 'status').children(!used && text)
		);

const WITHOUT_SHORT_TEXT: readonly string[] = ['markdown', 'code', 'file', 'relations', 'secret'];

const copyLabel = (label: string) => `Copy ${label.toLowerCase()}`;

const answerOf = <Msg>(h: Html.H<Msg>, values: (typeof Answered.Type)['values'], paged: boolean) =>
	h.dl.class(cn('flex flex-col gap-5', paged && 'p-4 lg:p-6')).children(
		values.map(({ label, value }) =>
			h.div
				.key(label)
				.class('flex flex-col gap-2')
				.children(
					h.dt.class('font-medium').children(label),
					h.dd.class('flex items-center gap-2 rounded-md border px-3 py-2').children(
						h.span.class('min-w-0 flex-1 wrap-anywhere select-all').children(value),
						values.length > 1 &&
							CopyButton(h, {
								key: label,
								props: { text: value, label: copyLabel(label), class: '' }
							})
					)
				)
		)
	);

const withoutLines = <Group extends { readonly items: readonly Entry[] }>(group: Group) => {
	const others = group.items.filter(({ lines }) => !lines);
	return [
		...(others.length > 0 ? [{ ...group, items: others }] : []),
		...group.items.flatMap((entry) =>
			entry.lines
				? [{ ...group, id: entry.field.id, title: entry.field.title, items: [entry] }]
				: []
		)
	];
};

const ONE_LINE = 'Was';
const NO_LONGER = 'You can no longer change this. It will not be saved.';

const chosenRecords = <Msg>(
	h: Html.H<Msg>,
	{ count, rows, names, chosen }: Many,
	{ one, other }: Kit['noun']
) => {
	const others = (count ?? 0) - names.length;
	const named = names.join(', ');
	const whose = () => {
		if (count === null)
			return rows?.areOwn ? `The action will take each ${one} that they name once.` : '';
		if ('run' in chosen)
			return `Also ${count === 1 ? 'when somebody changed it' : 'those that somebody changed'} since the import.`;
		return names.length > 0 && others > 0
			? `${named} and ${others.toLocaleString('en')} more`
			: named;
	};
	const said = whose();
	return h.div
		.key('chosen')
		.class('not-last:mb-5')
		.children(
			h.div
				.class('flex flex-col gap-0.5 rounded-md border bg-muted/50 px-3 py-2')
				.children(
					h.p
						.class('font-medium tabular-nums')
						.children(
							count === null
								? (rows?.said ?? '')
								: `${count.toLocaleString('en')} ${'run' in chosen ? 'new' : 'selected'} ${count === 1 ? one : other}`
						),
					said !== '' && h.p.class('text-pretty wrap-anywhere text-muted-foreground').children(said)
				)
		);
};

const NO_KEY = 'The server lacks its key, so nobody can change this. The other fields will save.';

export type InputNeeds = ReadChoices | AsksSource;

export interface FormInLook<Msg> {
	readonly model: typeof FormModel.Type;
	readonly entries: readonly Entry[];
	readonly isOpen: (id: string) => boolean;
	readonly busy: boolean;
	readonly idOf: (id: string) => string;
	readonly inputOf: (entry: Entry) => View.Content<Msg, InputNeeds>;
	readonly onTyped: (typed: Draft, also?: Draft) => Msg;
}

export interface Look {
	readonly Frame: typeof Surface;
	readonly bodyOf: <Msg>(h: Html.H<Msg>, form: FormInLook<Msg>) => View.Children<Msg, InputNeeds>;
}

export const recordFormOf = (
	kit: Kit,
	linesFor?: LinesFor,
	files?: FormFiles,
	look?: Look,
	hangs?: Hangs,
	links?: LinkPanel,
	copiedFrom?: typeof CopiedFrom
) => {
	const { resource, queries, noun } = kit;
	const { schema } = resource;
	const rule = ruleOf(resource);
	const { resourceName } = resource;
	const { Answer } = queries;
	const Fields = Html.ref(`${resourceName}Fields`, 'div');
	const fallback = [kit.create, kit.update, ...resource.actions].find((action) => action);

	const FormMessage = UiSchema.TaggedEnum({
		ChangedProps: {},
		LoadedChoices: {},
		OpenedChoices: {},
		Typed: { ...Draft.fields, upload: MayStart, also: Schema.optional(Draft) },
		Moved: { id: Schema.String, state: UploadState },
		TookTheirs: { inputs: Names, focus: Schema.String },
		Told: Heard,
		KeptMine: { inputs: Names, keys: Schema.NullOr(Names), focus: Schema.String },
		PickedLanguage: { language: Schema.String },
		WentTo: {
			language: Schema.UndefinedOr(Schema.String),
			focus: Schema.String,
			key: Schema.NullOr(Schema.String)
		},
		ToggledAgain: { again: Schema.Boolean },
		Submitted: { keeps: Schema.Boolean },
		Answered: { answer: Answer },
		AnsweredStart: { answer: StartAnswer },
		WaitedForAnswer: { late: Schema.Boolean },
		Weighed: { learned: Held },
		FoundMade: { toast: Schema.NullOr(Schema.String) },
		Placed: {},
		AskedToLeave: {},
		Closed: { leaving: Schema.Boolean },
		Released: {},
		Settled: {}
	});
	type FormMessage = typeof FormMessage.Type;
	const ReadRecordAgain = Command.make(
		'ReadRecordAgain',
		{ args: { id: Schema.String } },
		({ id }) => Effect.as(queries.ReadRecord.invalidate({ id }), Component.noop)
	);
	type Step = Component.Update<
		FormModel,
		FormMessage,
		typeof FormEvents.Type,
		FormProps,
		{ readonly choices: Component.QueryMany<typeof ReadChoices> }
	>;

	const actionIn = ({ seen }: Pick<FormModel, 'seen'>): AnyAction | undefined =>
		(seen.action === null ? undefined : kit.actionNamed(seen.action)) ?? fallback;
	const asksForSecret = (model: FormModel) => {
		const action = actionIn(model);
		const inputs = model.open && action ? Object.values(kit.inputs(action)) : [];
		return inputs.some(({ kind }) => kind === 'secret');
	};
	const isForm = (action: AnyAction | undefined) => action === kit.create || action === kit.update;
	const linking = (model: Pick<FormModel, 'seen'>) =>
		links?.adds(actionIn(model)) ? links : undefined;
	const ownEnd = (model: Pick<FormModel, 'seen'>) => linking(model)?.ownEnd(model.seen);
	const otherAt = (model: FormModel, id: string) => {
		const other = linking(model)?.otherAt(id, model);
		return other === undefined ? {} : { other };
	};

	const viewOf = (model: FormModel) => {
		const action = actionIn(model);
		const record = model.row?.record ?? null;
		const states = [model.newest, model.row].flatMap((state) => state ?? []);
		const { many } = model.seen;
		const own = action
			? entriesOf(kit, action, states[0]?.record, many ? undefined : linesFor, !many && !!files)
			: [];
		const shown = rule?.withCopies(kit, own) ?? own;
		const all = many ? shown.filter(({ asked }) => asked) : shown;
		const { drafts, seen, row, newest, carried } = model;
		const found = accessIn(
			kit,
			all,
			drafts,
			seen.person,
			row,
			newest,
			model.shown,
			action?.sets,
			carried.brought
		);
		const used = rule?.usedAmong(kit, all, found, record, carried.awaited);
		const entries = used?.entries ?? all;
		const access = found.now;
		const open = openIn(entries, access);
		const suggested = row ? [] : model.suggested;
		const before: Readonly<Record<string, string | undefined>> = {
			...model.base.drafts,
			...Struct.pick(drafts, suggested)
		};
		const changed = changedIn(open, model.drafts, before);
		const told = [...changed, ...Object.keys(model.seen.given), ...suggested];
		const sent = sentIn(entries, told, record);
		const locked = lockedIn(sent, found, model.newest?.record ?? null);
		return {
			action,
			all,
			entries,
			absent: used?.absent ?? [],
			used,
			found,
			access,
			open,
			losses: rule?.lossesIn(kit, action, found) ?? [],
			missing: entries.filter(({ field: { id } }) => id in locked && locked[id] === undefined),
			typed: nestedIn(all, {
				...used?.blanks,
				...locked,
				...typedIn(openIn(sent, access), model.drafts, told, states)
			}),
			before,
			changed,
			lost: changedIn(
				entries.filter(
					({ field: { id } }) => access.get(id) !== 'open' && model.writable.includes(id)
				),
				model.drafts,
				before
			)
		};
	};

	const writableIn = (model: FormModel, lost: readonly string[] = []) => [
		...viewOf(model).open.map(({ field: { id } }) => id),
		...lost
	];

	type Viewed = Pick<ReturnType<typeof viewOf>, 'open' | 'used'>;
	const recordOf = ({ row }: FormModel, { used }: Viewed) => ({ ...row?.record, ...used?.copies });

	const followedIn = (model: FormModel, view: Viewed, { followed }: Entry['field']) =>
		followed({ ...model.drafts, ...view.used?.waits }, recordOf(model, view));

	const choicesAsked = (model: FormModel, view: Viewed = viewOf(model)) => {
		const { open } = view;
		const carried = rule?.carriedAmong(kit, actionIn(model), open, model);
		return open.flatMap(({ field }) => {
			const { id, relation } = field;
			const { follows, waitsFor } = followedIn(model, view, field);
			const form = formOf(model);
			if (!relation || waitsFor !== undefined || id === ownEnd(model)) return [];
			const other = otherAt(model, id);
			const asked = { resource: resourceName, form, field: id, follows, search: '', ...other };
			const held = [
				model.waiting.includes(id) || carried?.includes(id) ? model.drafts[id] : '',
				model.waiting.includes(id) ? model.fallen[id]?.id : ''
			];
			return [asked, ...held.flatMap((chosen) => (chosen ? [{ ...asked, chosen }] : []))];
		});
	};

	type ReadSoFar = Pick<Component.KeyedResults<typeof ReadChoices>, 'get'>;
	const NOTHING_YET: ReadSoFar = { get: () => Option.none() };

	const unasked = (model: FormModel, id: string, chosen?: string): Choices | undefined => {
		const { drafts, base } = model;
		const view = viewOf(model);
		const fieldAt = (at: string) => view.open.find(({ field }) => field.id === at)?.field;
		const field = fieldAt(id);
		const { lead = '', loads } = field ? followedIn(model, view, field) : {};
		if (loads) return undefined;
		const isAsOpened = drafts[lead] === base.drafts[lead] && chosen === base.drafts[id];
		return fieldAt(lead)?.relation && !isAsOpened ? NONE : UNTOLD;
	};

	const choicesIn = (
		model: FormModel,
		results: ReadSoFar,
		id: string,
		chosen?: string,
		once = false
	): Choices | undefined => {
		const asked = choicesAsked(model).find(({ field }) => field === id);
		if (!asked) return unasked(model, id, chosen);
		const question = chosen === undefined ? asked : { ...asked, chosen };
		const answer = Option.map(results.get(question), ({ result }) => result);
		if (Option.exists(answer, isRefusedRead)) return UNTOLD;
		return Option.getOrElse(Option.flatMap(answer, AsyncResult.value), () =>
			once && Option.exists(answer, AsyncResult.isFailure) ? UNTOLD : undefined
		);
	};

	const formerOf = (model: FormModel, { field, lines }: Entry, before: string | undefined) => {
		const { id, kind, textOf } = field;
		const draft = model.drafts[id];
		if (lines || kind === 'secret' || before === undefined || draft === before) return undefined;
		if (kind === 'file' && [draft, before].includes('')) return undefined;
		if (!model.row || actionIn(model) !== kit.update) return undefined;
		return `Was ${textOf(before, model.base.labels[id]) || 'empty'}`;
	};

	const helpFor = (
		model: FormModel,
		entry: Entry,
		before: string | undefined,
		results: ReadSoFar
	) => {
		const { field, lines } = entry;
		const { id, title, help, follows } = field;
		if (lines) return help;
		const former = formerOf(model, entry, before);
		if (model.row && former !== undefined) {
			const owner = ownerOf(entry);
			const lasting = kit.lastingIn([owner], valuesOf(model.row.record));
			return lasting === '' ? former : `${former}. ${lasting}`;
		}
		if (help !== undefined) return help;
		const linked = linking(model)?.helpAt(id, model.seen);
		if (linked !== undefined) return linked;
		const choices = follows.length > 0 ? choicesIn(model, results, id) : undefined;
		const count = choices?.complete ? choices.entries.length : 0;
		return count > 1 ? `${count} ${pluralOf(title.toLowerCase())} to choose from` : undefined;
	};

	const isAsking = (model: FormModel) => files?.isAsking(viewOf(model).open, model) ?? false;
	const isUploading = (model: FormModel) =>
		isAsking(model) || (files?.unfinishedIn(viewOf(model).open, model).running.length ?? 0) > 0;

	const turned = (before: FormModel, after: FormModel): FormModel => {
		const view = viewOf(after);
		return {
			...after,
			writable: writableIn(after, view.lost),
			...rule?.turnedIn(kit, viewOf(before), view, before.appeared, after)
		};
	};

	const isLeftOut = ({ seen }: FormModel, entry: Entry) =>
		actionIn({ seen }) === kit.create &&
		!(entry.field.id in seen.given) &&
		kit.staysClosed(ownerOf(entry), seen.person);

	const valuesOn = (model: FormModel, view = viewOf(model)) => {
		const { entries, access, lost, used } = view;
		const seen = entries.filter(
			(entry) => entry.asked && access.get(entry.field.id) !== 'hidden' && !isLeftOut(model, entry)
		);
		const closed = seen.filter(
			({ field: { id } }) => access.get(id) !== 'open' && !lost.includes(id)
		);
		const stored = draftsOf(closed, model.newest);
		return (drafts: Drafts) => ({ ...used?.copies, ...valuesAt(seen, { ...drafts, ...stored }) });
	};

	const countedIn = (model: FormModel) => ({
		values: valuesOn(model)(model.drafts),
		brought: model.carried.brought
	});

	const touched = (before: FormModel, after: FormModel, ids: readonly string[]): FormModel => {
		const action = actionIn(after);
		const followers = action ? ids.flatMap((id) => followersOf(kit.inputs(action), id)) : [];
		const { open } = viewOf(after);
		return {
			...after,
			waiting: [...new Set([...after.waiting, ...followers])].filter((id) => !ids.includes(id)),
			problems: after.problems.filter((problem) =>
				stillTold(problem, open, [...ids, ...followers], before.drafts, after.drafts)
			)
		};
	};

	const counted = (typed: FormModel, held?: readonly string[]): FormModel => {
		const action = actionIn(typed);
		const before = typed.counted;
		if (!action || Equal.equals(countedIn(typed), before)) return typed;
		const filledAfter = (
			model: FormModel,
			filled: readonly string[],
			rounds: number
		): FormModel => {
			const view = viewOf(model);
			const { open } = view;
			const free = open.filter(
				({ field: { id } }) =>
					model.suggested.includes(id) || (model.drafts[id] === '' && held?.includes(id) === false)
			);
			const came = open.flatMap(({ field: { id } }) => (typed.writable.includes(id) ? [] : [id]));
			const drafts = suggestedIn(
				action,
				free,
				[...came, ...filled],
				before.values,
				{ ...model.drafts, ...rule?.filledIn(kit, action, came, free, before, model) },
				valuesOn(model, view)
			);
			const fresh = Object.keys(drafts).filter((id) => drafts[id] !== model.drafts[id]);
			const all = [...filled, ...fresh];
			const suggested = [...new Set([...model.suggested, ...fresh])];
			const next = { ...model, drafts, suggested };
			return fresh.length > 0 && rounds > 0
				? filledAfter(next, all, rounds - 1)
				: turned(typed, touched(typed, { ...next, counted: countedIn(next) }, all));
		};
		return filledAfter(typed, [], Object.keys(typed.drafts).length);
	};

	const carry = (given: FormModel, results: ReadSoFar, held?: readonly string[]): FormModel => {
		const model = counted(given, held);
		const carried = rule?.broughtTo(
			kit,
			actionIn(model),
			model,
			() => viewOf(model).open,
			(id, chosen) => choicesIn(model, results, id, chosen, true)
		);
		return !carried || Equal.equals(carried, model.carried)
			? model
			: turned(model, counted({ ...model, carried }, held ?? []));
	};

	const withHelp = (model: FormModel, results: ReadSoFar): FormModel => {
		const view = viewOf(model);
		const { entries, before } = view;
		const help = Object.fromEntries(
			entries.flatMap((entry) => {
				const { id } = entry.field;
				const own = helpFor(model, entry, before[id], results);
				const text = rule ? rule.helpWith(kit, view, id, own) : own;
				return text === undefined ? [] : [[id, text]];
			})
		);
		const clipped = entries.flatMap((entry) => {
			const { id } = entry.field;
			const former = formerOf(model, entry, before[id]);
			return former !== undefined && former === help[id] ? [id] : [];
		});
		const notes = Object.fromEntries(
			entries.map(({ field: { id } }) => {
				const shown = model.notes[id] ?? [];
				const text = clipped.includes(id) ? ONE_LINE : help[id];
				return [id, text === undefined || shown.includes(text) ? shown : [...shown, text]];
			})
		);
		return { ...model, help, clipped, notes, stopped: model.stopped && isUploading(model) };
	};

	const runOf = (model: FormModel) => {
		const { action, entries, missing } = viewOf(model);
		if (!action || model.run._tag !== 'Idle' || missing.length === 0) return model.run;
		const mayCome = model.row ? [] : mayComeIn(kit, entries, model.seen.person);
		const never = viewOf({ ...model, drafts: model.base.drafts }).missing.filter(
			({ field: { id } }) => !mayCome.includes(id)
		);
		const isStuck = never.length > 0;
		if (!isStuck && !model.named) return model.run;
		const named = isStuck ? never : missing;
		const titles = [...new Set(named.map(({ field }) => `"${wholeTitleOf(field)}"`))];
		const [value, them] = titles.length === 1 ? ['value', 'it'] : ['values', 'them'];
		const needs = `This needs the ${value} of ${titles.join(' and ')}, and`;
		const task =
			action === kit.create
				? `create ${withArticle(noun.one)}`
				: action === kit.update
					? `save this ${noun.one}`
					: 'do this';
		return isStuck
			? Run.Refused({
					title: `You cannot ${task}`,
					reason: `${needs} you may not see or change ${them}. Ask somebody who may.`
				})
			: Run.Lacking({
					title: `You cannot ${task} yet`,
					reason: `${needs} with these inputs you may not see or change ${them}. Change another input.`
				});
	};

	const startWith = (props: FormProps, language = '', round = 0): FormModel => {
		const { row, copied, person } = props;
		const { drafts, labels, ...kept }: Partial<TypedAhead> = (round === 0 && props.typed) || {};
		const action = actionIn({ seen: props });
		const entries = action ? entriesOf(kit, action, null, linesFor, !!files) : [];
		const given = {
			...props.given,
			...(copied && copiedFrom?.(kit, entries, copied, person))
		};
		const seen = { ...props, given };
		const own = linking({ seen })?.startsWith(seen);
		const base = {
			drafts: {
				...draftsOf(entries, row),
				...Record.map(given, ({ id }) => id),
				...own?.drafts
			},
			labels: {
				...(row && knownLabels(labelsOf(row))),
				...Record.map(given, ({ label }) => label),
				...own?.labels
			}
		};
		const started: FormModel = {
			open: seen.open,
			seen,
			round,
			language,
			row,
			newest: row,
			former: row,
			now: null,
			drafts: { ...base.drafts, ...drafts },
			labels: { ...base.labels, ...labels },
			base,
			help: {},
			clipped: [],
			notes: {},
			problems: [],
			went: { turn: round, key: null },
			writable: [],
			told: [],
			suggested: [],
			shown: [],
			appeared: [],
			waiting: entries.flatMap(({ field: { id, kind } }) =>
				id in given && kind === 'relation' && id !== ownEnd({ seen }) ? [id] : []
			),
			carried: { brought: {}, awaited: [] },
			counted: { values: {}, brought: {} },
			refits: entries.length,
			fallen: {},
			submits: false,
			stopped: false,
			leftOut: [],
			named: false,
			again: false,
			saved: false,
			keeps: false,
			kept: false,
			attempt: null,
			files: NO_UPLOADS,
			answer: null,
			late: false,
			lasts: null,
			adding: null,
			weighed: null,
			run: Run.Idle()
		};
		const blank = row ? started : { ...started, drafts: draftsOf(entries, null) };
		const unnamed = entries.flatMap((entry) =>
			action?.suggests[ownerOf(entry)] ? [] : [entry.field.id]
		);
		const writable = writableIn(blank);
		const model = counted({ ...started, writable, counted: countedIn(blank), ...kept }, unnamed);
		return { ...model, appeared: [], writable: writableIn(model) };
	};

	const isDirty = (model: FormModel) => {
		const { changed, lost } = viewOf(model);
		return !model.saved && changed.length + lost.length > 0;
	};

	const storedFor = (model: FormModel, among: readonly string[]) => {
		const drafts = draftsOf(viewOf(model).all, model.newest);
		const labels = model.newest ? labelsOf(model.newest) : {};
		const pick = (from: Labels) => Object.fromEntries(among.map((id) => [id, from[id] ?? '']));
		const stored = { drafts: pick(drafts), labels: pick(labels) };
		return {
			drafts: { ...model.drafts, ...stored.drafts },
			labels: { ...model.labels, ...stored.labels },
			suggested: model.suggested.filter((id) => !among.includes(id)),
			base: {
				drafts: { ...model.base.drafts, ...stored.drafts },
				labels: { ...model.base.labels, ...stored.labels }
			}
		};
	};

	const withReturned = (model: FormModel, entries: readonly Entry[]): FormModel => {
		const { newest, problems } = model;
		const returned = problems.filter(
			({ inputs: [field = ''], missed = [] }) =>
				missed.length > 0 &&
				missed.every((id) => idsIn(newest?.record[field as never]).includes(id))
		);
		if (!newest || returned.length === 0) return model;
		const chosen = returned.flatMap(({ inputs: [field = ''], missed = [] }) =>
			missed.map((id) => ({ field, id }))
		);
		const lists = entries.filter(({ field }) => chosen.some((each) => each.field === field.id));
		const before = withoutRefused(newest, { chosen });
		return {
			...model,
			...carriedOver(lists, model, before, newest),
			problems: problems.filter((problem) => !returned.includes(problem))
		};
	};

	const withShown = (
		model: FormModel,
		among = model.problems.flatMap(({ inputs }) => inputs)
	): FormModel => ({
		...model,
		shown: rule?.shownWith(model.shown, viewOf(model).absent, among) ?? []
	});

	const withNewest = (model: FormModel, newest: AnyRow): FormModel => {
		const { all, before, changed, used } = viewOf(model);
		const entries = all.filter(({ field: { id } }) => !(id in (used?.copied ?? {})));
		const stored = draftsOf(entries, newest);
		const inLines = entries.flatMap(({ field: { id }, lines }) => (lines ? [id] : []));
		const settled = entries.flatMap(({ field: { id }, lines }) =>
			!lines &&
			!model.waiting.includes(id) &&
			(model.suggested.includes(id)
				? before[id] !== stored[id]
				: [before[id], stored[id]].includes(model.drafts[id]))
				? [id]
				: []
		);
		const former = model.former && readSince(resource, model.former, newest);
		const next = { ...model, newest, former };
		const compared = Object.keys(stored).filter(
			(id) => !inLines.includes(id) && (before[id] !== undefined || settled.includes(id))
		);
		const taken = { ...next, ...storedFor(next, settled), base: storedFor(next, compared).base };
		return withReturned(withShown(counted(taken), changed), entries);
	};

	const withRightBack = (model: FormModel, { person, tries }: FormProps): FormModel => {
		const action = actionIn(model);
		const isBack =
			model.run._tag === 'Refused' &&
			tries === 0 &&
			person !== model.seen.person &&
			action !== undefined &&
			kit.mayDo(action, person);
		return isBack ? { ...model, run: Run.Idle(), now: null } : model;
	};

	const follow = (before: FormModel, given: FormProps): FormModel => {
		const model = withRightBack(before, given);
		const isSameTurn = model.open && model.seen.turn === given.turn;
		const props = {
			...given,
			row: given.row && stillLocked(given.row, model),
			given: isSameTurn ? model.seen.given : given.given,
			copied: isSameTurn ? model.seen.copied : given.copied
		};
		if (!props.open) return { ...model, open: false };
		if (!isSameTurn) return startWith(props);
		const isResting = !model.saved && ['Idle', 'Lacking'].includes(model.run._tag);
		if (!isResting || !props.row || isSame(props.row, model.seen.row))
			return { ...model, seen: { ...props, row: model.seen.row } };
		const isNewer = props.action === kit.update?.actionName && !isSame(props.row, model.row);
		const next = withNewest({ ...model, seen: props }, props.row);
		return isNewer && !isDirty(next)
			? {
					...startWith(props, model.language, model.round),
					notes: model.notes,
					kept: model.kept,
					adding: model.adding
				}
			: next;
	};

	const settle = (given: FormModel, results: ReadSoFar, held?: readonly string[]): FormModel => {
		const arrived = files?.withArrived(viewOf(given).all, given) ?? given.drafts;
		const model = carry({ ...given, drafts: arrived }, results, held);
		const action = actionIn(model);
		if (!action || model.waiting.length === 0) return withHelp(model, results);
		const { drafts, labels, waiting, fallen } = fitted(
			kit.inputs(action),
			model,
			(id, drafts, chosen) =>
				chosen === undefined && id in model.seen.given
					? UNTOLD
					: choicesIn({ ...model, drafts }, results, id, chosen)
		);
		const among = Object.keys(model.seen.given).filter((id) => model.waiting.includes(id));
		const base = {
			...model.base,
			drafts: { ...model.base.drafts, ...Struct.pick(drafts, among) }
		};
		const next = { ...model, base, drafts, labels, waiting, fallen };
		return model.refits > 0 && !Equal.equals(drafts, model.drafts)
			? settle({ ...next, refits: model.refits - 1 }, results, held ?? [])
			: withHelp({ ...next, counted: countedIn(next) }, results);
	};

	const type = (
		model: FormModel,
		results: ReadSoFar,
		{ input, draft, label, upload }: Draft & { readonly upload?: Starts | undefined }
	) => {
		const submits = model.submits && upload !== undefined && model.files.asks.includes(input);
		const typed = {
			...model,
			drafts: { ...model.drafts, [input]: draft },
			labels: { ...model.labels, [input]: label },
			suggested: model.suggested.filter((id) => id !== input),
			shown: model.shown.filter((field) => !rule?.isLedBy(schema, field, input)),
			refits: Object.keys(model.drafts).length,
			fallen: Struct.omit(model.fallen, [input]),
			submits,
			stopped: !submits && (model.submits || model.stopped),
			attempt: null,
			files: (upload && files?.started(model, input, upload)) ?? model.files,
			run: Run.Idle()
		};
		const held = [input];
		return settle(turned(model, counted(touched(model, typed, held), held)), results, held);
	};

	const takeTheirs = (model: FormModel, results: ReadSoFar, taken: readonly string[]) => {
		const next = {
			...model,
			...storedFor(model, taken),
			refits: Object.keys(model.drafts).length,
			fallen: Struct.omit(model.fallen, taken),
			shown: model.shown.filter((field) => !taken.includes(field)),
			problems: model.problems.filter(({ inputs }) => !inputs.some((id) => taken.includes(id)))
		};
		return settle(turned(model, counted(touched(model, next, taken))), results);
	};

	const nameOf = ({ row, seen }: FormModel) =>
		row ? kit.titleOf(row, seen.person) : `The ${noun.one}`;

	const titleOf = (model: FormModel) => {
		const action = actionIn(model);
		const { row, seen } = model;
		if (!action) return '';
		if (seen.many) return titleOfMany(action, noun, seen.many.count);
		const linked = linking(model);
		if (linked) return linked.titleOf(action, seen);
		return action === kit.create
			? `New ${noun.one}`
			: surfaceTitle(action, kit, row ? kit.titleOf(row, seen.person) : '');
	};

	const notStarted = (
		model: FormModel,
		reason: string,
		run: 'Refused' | 'Lacking' = 'Refused'
	) => ({
		...model,
		run: Run[run]({ title: 'Nothing has started', reason })
	});

	const refuse = (model: FormModel, reason: string, run: 'Refused' | 'Lacking' = 'Refused') => {
		const action = actionIn(model);
		const { now, seen } = model;
		if (action?.gives) return notStarted(model, reason, run);
		if (!action || isForm(action))
			return {
				...model,
				run: Run[run]({ title: `${nameOf(model)} was not saved`, reason })
			};
		const gone = now === null && seen.row !== null && action.removes;
		const [state] = Object.entries(action.sets);
		const already = state !== undefined && now?.[state[0]] === state[1];
		const stands = already || gone ? 'is already' : action.ask ? 'was not' : 'is not';
		const title = `${nameOf(model)} ${stands} ${doneWith(action)}`;
		return { ...model, run: Run[run]({ title, reason }) };
	};

	const tell = <R>(
		step: Component.Step<FormModel, FormMessage, typeof FormEvents.Type, R>,
		model: FormModel,
		[title, text]: readonly [string, string],
		isSending = false
	) =>
		step.send(
			ToastProvider,
			waitingToast(String(model.seen.turn), title, `${titleOf(model)}. ${text}`, isSending)
		);

	const toldAtOnce = <R>(
		$: Step,
		step: Component.Step<FormModel, FormMessage, typeof FormEvents.Type, R>,
		answer: (typeof Answer.Type | typeof StartAnswer.Type)['_tag'],
		shows = false
	) => {
		const { tries, turn } = $.model.seen;
		if (tries === 0) return step;
		if (answer === 'Unanswered')
			return tell(step, $.model, UNANSWERED).emit(FormEvents.Unanswered());
		if (answer === 'Saved' && !shows) return step.emit(FormEvents.Settled());
		const known = step.send(ToastProvider, { _tag: 'RequestedClose', id: String(turn) });
		return answer === 'Started' ? known.emit(FormEvents.Settled()) : known;
	};

	const told = ($: Step, model: FormModel, leaves = false) => {
		const typed = Struct.pick(model, ['drafts', 'labels', 'suggested', 'carried', 'counted']);
		const step = $.set(model);
		return look ? step.emit(FormEvents.Typed({ typed, leaves })) : step;
	};

	const moved = ($: Step, id: string, state: UploadState) => {
		const next = { ...$.model, ...files?.moved($.model, id, state) };
		const model = settle(next, $.queries.choices);
		return model.submits ? submit($, model, true) : model;
	};

	const submit = ($: Step, model: FormModel, isLate = false) => {
		const awaits = model.waiting.length + model.carried.awaited.length > 0;
		if (awaits || isAsking(model)) return $.set({ ...model, submits: true });
		const { action, entries, found, open, missing, typed, changed, lost, losses, used } =
			viewOf(model);
		if (!action) return $.set(model);
		const problems = problemsIn(
			action,
			open,
			{ ...model.drafts, ...used?.waits },
			model.base.drafts
		);
		if (missing.length > 0) return $.set({ ...model, submits: false, named: true, problems });
		const isEmpty = action === kit.update && changed.length === 0;
		const goesOn = isLate && action === kit.update;
		const leftOut = lost.filter((id) => !model.told.includes(id));
		const isNews = !goesOn && leftOut.some((id) => !model.leftOut.includes(id));

		if (isNews || (isEmpty && lost.length > 0))
			return $.set({ ...model, submits: false, told: lost });
		if (problems.length + losses.length > 0) return $.set({ ...model, submits: false, problems });
		if (isEmpty) {
			const unchanged = $.set({ ...model, submits: false });
			return model.keeps ? unchanged : unchanged.emit(FormEvents.Closed());
		}
		const misfits = isForm(action)
			? misfitsIn(kit, entries, model.drafts, found, model.newest?.record ?? null)
			: [];
		const named = misfits.filter(({ inputs }) => inputs.length > 0);
		if (named.length > 0) return $.set({ ...model, submits: false, problems: named });
		if (misfits.length > 0) {
			const reasons = misfits.map(({ message }) => message).join(' ');
			return $.set(refuse({ ...model, submits: false, problems: [] }, reasons, 'Lacking'));
		}
		const { unsent = [], running = [] } = files?.unfinishedIn(open, model) ?? {};
		if (unsent.length > 0) return $.set({ ...model, submits: false, problems: unsent });
		if (running.length > 0) return $.set({ ...model, submits: true, problems });
		const sent = $.set({
			...model,
			submits: false,
			leftOut,
			problems,
			late: false,
			run: Run.Sending()
		});
		const sending = model.seen.tries > 1 ? tell(sent, model, NO_ANSWER_YET, true) : sent;
		const { many } = model.seen;
		if (many)
			return sending.run(
				StartRun.make({
					resource: resourceName,
					action: action.actionName,
					chosen: many.chosen,
					typed,
					attempt: model.attempt
				}).pipe(Command.map((answer) => FormMessage.AnsweredStart({ answer })))
			);
		return sending.run(
			queries.RunAction.make({
				action: action.actionName,
				record:
					model.row &&
					sentFrom(
						resource,
						model.row,
						action === kit.update ? [...changed, ...(found.emptied ?? [])] : undefined
					),
				picked: linking(model)?.pickedFrom(model.seen),
				typed,
				attempt: model.attempt,
				newId: model.files.newId,
				form: formOf(model)
			}).pipe(Command.map((answer) => FormMessage.Answered({ answer })))
		);
	};

	const withInvalid = (
		model: FormModel,
		inputs: Extract<typeof StartAnswer.Type, { readonly _tag: 'Invalid' }>['inputs']
	) => {
		const problems = viewOf(model).open.flatMap(({ field, lines }) => {
			if (lines) return lines.refusedIn(inputs);
			const wrong = inputs.find(({ input }) => input === field.id);
			return wrong ? [{ inputs: [field.id], message: wrong.message ?? field.invalid }] : [];
		});
		return problems.length > 0 ? { ...model, problems } : undefined;
	};

	const answeredStart = ($: Step, answer: typeof StartAnswer.Type) => {
		const idle = { ...$.model, run: Run.Idle() };
		return StartAnswer.match(answer, {
			Started: ({ id }) => $.set({ ...$.model, saved: true }).emit(FormEvents.Started({ id })),
			Refused: ({ field }) =>
				$.set(
					notStarted(
						idle,
						field === null
							? 'The server does not start this. Close it and try again.'
							: `The filter "${kit.filterTitle(field)}" is closed to you.`
					)
				),
			Invalid: ({ inputs }) => $.set(withInvalid(idle, inputs) ?? notStarted(idle, NOT_ACCEPTED)),
			Denied: () => $.set(notStarted(idle, NO_RIGHT)),
			Unanswered: ({ attempt }) => $.set({ ...idle, attempt, run: Run.Unanswered() })
		});
	};

	const answered = ($: Step, answer: typeof Answer.Type) => {
		const { model } = $;
		const action = actionIn(model);
		const followed = follow({ ...model, run: Run.Idle() }, $.props);
		if (!action) return $.set(followed);
		const idle =
			answer._tag === 'Refused' && followed.row
				? { ...followed, row: withoutRefused(followed.row, answer.rejection) }
				: followed;
		const view = viewOf(idle);
		const { all, open, changed, lost } = view;
		const { row, newest } = idle;
		return Answer.match(answer, {
			Saved: ({ reply, attempt, at, sent }) => {
				if (action.gives)
					return $.set({ ...model, saved: true }).emit(FormEvents.Started({ id: attempt.newId }));
				const reported = action.saves?.(reply as never, sent as never) ?? null;
				const id = reported?.id ?? row?.record.id;
				const record = action.removes ? null : { ...action.sets, ...reported };
				const typedLabels = isForm(action) ? model.labels : {};
				const linked = linking(model)?.labelsIn(model, reported);
				const labels = linked
					? { ...Struct.omit(typedLabels, resource.between ?? []), ...linked }
					: typedLabels;
				const { typed, changed: edited } = viewOf(model);
				const known = row ? valuesOf(row.record) : typed;
				const saved = { ...known, ...mergedInto(resource.schema.fields, known, reported ?? {}) };
				const named = reported
					? kit.titleOf({ ...row, record: saved as AnyRow['record'], labels }, model.seen.person)
					: nameOf(model);
				const title = !row && !('id' in typed) && named === id ? nameOf(model) : named;
				const done =
					action === kit.create ? 'created' : action === kit.update ? 'saved' : doneWith(action);
				const says = action.ask ? done : `is ${done}`;
				const change = id === undefined ? null : { resource: resourceName, id, at, record, labels };
				const current = newest && change && applySaved(resource, newest, [change]);
				const told = linking(model)?.toldOf(model) ?? `${title} ${says}`;
				const { leftOut } = model;
				const goesOn = (model.keeps || leftOut.length > 0) && reported && current;
				const stays = model.again && action === kit.create;
				const isAside = goesOn || stays || model.seen.nested || model.seen.undoes;
				const made =
					action === kit.create && id !== undefined && !model.seen.nested && !linking(model)
						? { resourceName, id }
						: undefined;
				const isOnItsPage =
					!look && kit.shapeOf(action) === 'page' && Record.isEmptyRecord(model.seen.given);
				const place = isAside ? undefined : action.opens?.(reply as never);
				const opens = place ?? (isAside || action.opens || !isOnItsPage ? undefined : made);
				const target = place?.href !== undefined && targetOf(place.title, place.href);
				const link = target && target.opens !== 'here' ? target : null;
				const shown = action.answer?.(reply as never, attempt.key as never);
				if (shown || link)
					return $.set({
						...model,
						attempt: null,
						saved: true,
						answer: {
							title: shown?.title ?? (link ? told : titleOf(model)),
							text: shown?.text ?? (link ? action.tells?.(reply as never) : undefined) ?? '',
							values: Object.entries(shown?.values ?? {}).map(([label, value]) => ({
								label,
								value
							})),
							link
						},
						run: Run.Idle()
					}).emit(FormEvents.Saved({ change, stays: true }));
				const isUnlinked =
					action.removes === true &&
					resource.between !== undefined &&
					kit.mayCreate(model.seen.person);
				const names = action.changed?.(reply as never);
				const before = (action === kit.update || isUnlinked) &&
					model.former && {
						row: model.former,
						changed: names ?? [],
						says: told,
						...(isUnlinked && { isUnlinked })
					};
				const event = { change, ...(before && { before }) };
				if (goesOn) {
					const row = stillLocked(current, model);
					const fresh = startWith({ ...idle.seen, row }, idle.language, idle.round + 1);
					return $.set(
						settle(
							{
								...fresh,
								former: knownIn(row, model.former),
								drafts: { ...fresh.drafts, ...Struct.pick(model.drafts, leftOut) },
								labels: { ...fresh.labels, ...Struct.pick(model.labels, leftOut) },
								writable: [...fresh.writable, ...leftOut],
								told: leftOut,
								leftOut,
								seen: idle.seen,
								files: idle.files,
								notes: idle.notes,
								kept: true
							},
							$.queries.choices
						)
					).emit(FormEvents.Saved({ ...event, stays: true }));
				}
				const { tries, turn, person, many, undoes } = model.seen;
				const isLive = tries > 0 || action.restores || action.undoneBy !== undefined;
				const ofRecord = `${resourceName} ${id}`;
				const live = before ? String(SAVED) : isLive ? String(turn) : ofRecord;
				const mayUndo = !undoes && (tries > 0 || action.undoneBy !== undefined);
				const owners = all.flatMap((entry) =>
					edited.includes(entry.field.id) ? [ownerOf(entry)] : []
				);
				const lasting = before && !names ? kit.lastingIn(owners, valuesOf(before.row.record)) : '';
				const offers = made && !opens && live === ofRecord;
				const waits = opens && isOnItsPage && live === ofRecord;
				const toastOf = offers ? lastingToast : waits ? openToast : successToast;
				const toast =
					mayUndo && kit.undoOf(action, { row, many }, person)
						? undoToast(String(turn), told)
						: lasting !== ''
							? lastingToast(live, told, lasting)
							: toastOf(live, told, action.tells?.(reply as never));
				const next = $.set(
					stays
						? settle(
								{ ...startWith(model.seen, '', model.round + 1), again: true },
								$.queries.choices
							)
						: { ...model, saved: true, lasts: waits ? live : null }
				)
					.send(ToastProvider, toast)
					.emit(FormEvents.Saved({ ...event, stays, opens }));
				const offered = offers
					? next.run(
							FindPlace.make({ opens: made, person, holds: false }).pipe(
								Command.map((route) => FormMessage.FoundMade({ toast: route && live }))
							)
						)
					: next;
				return stays
					? offered.run(FocusFirstInput.make({ ref: Fields }).pipe(Command.asNoop))
					: offered;
			},
			Refused: ({ rejection, labels }) => {
				const closed = linking(model)?.closedIn(model.seen, rejection);
				if (closed !== undefined) return $.set(refuse(idle, closed));
				const { refused, current, now, after, told } = refusalOn(
					kit,
					action,
					{
						person: model.seen.person,
						row,
						newest,
						open: [...open, ...view.absent].filter(({ field: { id } }) => id !== ownEnd(model)),
						typed: model
					},
					{ rejection, labels }
				);
				const locked = told.filter(({ isLocked }) => now && newest && isLocked);
				const problems = told.filter((problem) => !locked.includes(problem));
				if (told.length === 0 || problems.some(({ inputs }) => inputs.length === 0)) {
					const reasons = told.map(({ message }) => message).join(' ');
					const mayRepair = open.length > 0 && action.refusals[refused._tag]?.at !== undefined;
					if (current === undefined && mayRepair) return $.set(refuse(idle, reasons, 'Lacking'));
					const known = { ...idle, now: current === undefined ? { ...newest?.record } : now };
					return $.set(refuse(known, reasons));
				}
				if (!now || !newest || !after)
					return $.set(
						withShown({
							...idle,
							problems: problems.map(({ inputs, keys, message }) => ({
								inputs,
								keys,
								message,
								missed: missedIn(rejection, inputs)
							}))
						})
					);
				const ruled = rule?.refusedIn(kit, view, idle.drafts, problems);
				const atInputs = ruled?.atInputs ?? problems;
				const kept = new Set([
					...changed,
					...lost,
					...(ruled?.waiting ?? []),
					...atInputs.flatMap(({ inputs }) =>
						inputs.some((id) => changed.includes(id)) ? inputs : []
					)
				]);
				const stillNamed = Object.entries(labelsOf(newest)).filter(([id]) =>
					Equal.equals(valuesOf(now)[id], valuesOf(newest.record)[id])
				);
				const merged = {
					...after,
					labels: { ...Object.fromEntries(stillNamed), ...labels } as AnyRow['labels']
				};
				const former = readSince(resource, knownIn(merged, { record: current ?? {} }), newest);
				const opened = draftsOf(all, row);
				const fresh = startWith({ ...idle.seen, row: merged }, idle.language, idle.round);
				const mine = (values: Readonly<Record<string, string>>) =>
					Object.entries(values).filter(([id]) => kept.has(id));
				const typed = model.row ? carriedOver(all, model, model.row, merged) : model;
				const next = {
					...fresh,
					former,
					seen: idle.seen,
					writable: idle.writable,
					told: idle.told,
					suggested: idle.suggested.filter((id) => kept.has(id)),
					carried: idle.carried,
					counted: model.counted,
					files: idle.files,
					weighed: idle.weighed,
					drafts: { ...fresh.drafts, ...Object.fromEntries(mine(typed.drafts)) },
					labels: { ...fresh.labels, ...Object.fromEntries(mine(typed.labels)) },
					problems: atInputs.map(({ inputs, keys, by, message }) => {
						const isTheirs = inputs.some((id) => fresh.drafts[id] !== opened[id]);
						return { inputs, keys, message, by: by ?? (isTheirs ? '' : undefined) };
					})
				};
				const causes = ruled?.atCauses(viewOf(next).found) ?? [];
				const settled = withShown({ ...next, problems: [...causes, ...next.problems] });
				const reasons = [
					...locked.map(({ message }) => message),
					'Save again to keep your changes.'
				];
				return $.set(
					settle(
						locked.length === 0 ? settled : refuse(settled, reasons.join(' '), 'Lacking'),
						$.queries.choices
					)
				);
			},
			Invalid: ({ inputs }) => $.set(withInvalid(idle, inputs) ?? refuse(idle, NOT_ACCEPTED)),
			Denied: () => $.set(refuse({ ...idle, now: { ...newest?.record } }, NO_RIGHT)),
			Unanswered: ({ attempt }) => $.set({ ...model, attempt, run: Run.Unanswered() })
		});
	};

	return Html.component({
		name: `${resourceName}Form`,
		props: FormProps,
		model: FormModel,
		message: FormMessage,
		events: FormEvents,
		restore: false,
		queries: {
			choices: {
				queryMany: ReadChoices,
				args: ({ model }) => (model.open ? choicesAsked(model) : []),
				onChange: () => FormMessage.LoadedChoices()
			},
			available: {
				query: queries.ReadAvailable,
				args: ({ model }) => (asksForSecret(model) && !model.row ? {} : undefined)
			},
			found: {
				query: queries.ReadRecord,
				args: ({ model }) =>
					asksForSecret(model) && model.row && !model.row.secrets
						? { id: model.row.record.id }
						: undefined
			}
		}
	}).make({
		init: ({ props }) => {
			const begun = startWith(props);
			const begins = props.nested?.begins;
			const model = begins ? type(begun, NOTHING_YET, begins) : begun;
			return model.open ? settle(model, NOTHING_YET) : model;
		},
		onPropsChange: () => FormMessage.ChangedProps(),
		update: {
			ChangedProps: ($) => {
				const model = follow($.model, $.props);
				const { open, lasts } = $.model;
				if (!model.open)
					return open && lasts ? $.set(model).send(ToastProvider, endsToast(lasts)) : model;
				const next = settle(model, $.queries.choices);
				const isOver = next.submits && next.waiting.length === 0 && !isUploading(next);
				return isOver ? submit($, next, true) : next;
			},
			LoadedChoices: ($) => {
				if (!$.model.open || $.model.saved) return $.model;
				const model = settle($.model, $.queries.choices);
				return model.submits && model.waiting.length === 0 ? submit($, model) : told($, model);
			},
			OpenedChoices: ($) => {
				const { row } = $.model.seen;
				return row ? $.run(ReadRecordAgain.make({ id: row.record.id })) : $.model;
			},
			Moved: ($, { id, state }) => moved($, id, state),
			Typed: ($, { also, ...typed }) => {
				const { model } = $;
				const { input, upload } = typed;
				if (files && upload && 'asks' in upload)
					return $.set({
						...model,
						submits: model.submits && upload.asks,
						files: files.started(model, input, upload)
					});
				const record = recordOf(model, viewOf(model));
				const asked = model.adding?.asked(formOf(model), { ...model, record }, typed);
				return asked
					? $.set({ ...model, ...asked })
					: told(
							$,
							[typed, also].reduce<FormModel>(
								(model, each) => (each ? type(model, $.queries.choices, each) : model),
								follow({ ...model, run: Run.Idle() }, $.props)
							)
						);
			},
			TookTheirs: ($, { inputs, focus }) =>
				$.set(takeTheirs($.model, $.queries.choices, inputs)).run(
					FocusInput.make({ ref: Fields, id: focus }).pipe(Command.asNoop)
				),
			Told: ($, { news }) =>
				news.adding
					? $.set({ ...$.model, adding: news.adding })
					: $.emit(FormEvents.Told({ news })),
			KeptMine: ($, { inputs, keys, focus }) => {
				const step = $.evolve({
					problems: (problems) =>
						problems.filter(
							(problem) =>
								!inputs.some((id) => problem.inputs.includes(id)) ||
								(keys !== null && !problem.keys?.every((key) => keys.includes(key)))
						)
				});
				return keys === null
					? step.run(FocusInput.make({ ref: Fields, id: focus }).pipe(Command.asNoop))
					: step;
			},
			PickedLanguage: ($, { language }) => $.evolve({ language: () => language }),
			WentTo: ($, { language, focus, key }) => {
				const step = $.evolve({
					language: (shown) => language ?? shown,
					went: (went) => (key === null ? went : { turn: went.turn + 1, key })
				});
				return key === null
					? step.run(FocusInput.make({ ref: Fields, id: focus }).pipe(Command.asNoop))
					: step;
			},
			ToggledAgain: ($, { again }) => $.evolve({ again: () => again }),
			Submitted: ($, { keeps }) =>
				look && keeps
					? told($, $.model, true)
					: submit($, {
							...$.model,
							keeps,
							stopped: false,
							went: { turn: $.model.went.turn + 1, key: null }
						}),
			Answered: ($, { answer }) => {
				const shown = answered($, answer);
				const step = toldAtOnce($, shown, answer._tag, shown.model.answer !== null).emit(
					FormEvents.Told({ news: { answer, drafts: $.model.drafts } })
				);
				const file =
					answer._tag === 'Saved' && actionIn($.model)?.downloads?.(answer.reply as never);
				return file ? step.send(Downloads, DownloadsMessage.Given(file)) : step;
			},
			AnsweredStart: ($, { answer }) => toldAtOnce($, answeredStart($, answer), answer._tag),
			WaitedForAnswer: ($, { late }) => {
				const step = $.evolve({ late: () => late });
				return late && $.model.seen.tries > 0 ? tell(step, $.model, NO_ANSWER_YET, true) : step;
			},
			Weighed: ($, { learned }) => {
				const weighed = hangs?.after($.model, learned);
				if (!weighed) return $.model;
				const { stands } = weighed;
				return $.set({ ...$.model, weighed }).emit(FormEvents.Weighed({ stands }));
			},
			FoundMade: ($, { toast }) =>
				toast === null ? $.model : $.send(ToastProvider, offersOpen(toast)),
			Placed: ($) => $.emit(FormEvents.Placed()),
			AskedToLeave: ($) => $.evolve({ submits: () => false }),
			Closed: ($, { leaving }) =>
				leaving && !$.props.nested ? $.model : $.emit(FormEvents.Closed()),
			Released: ($) => $.emit(FormEvents.Released()),
			Settled: ($) => $.evolve({ answer: () => null }).emit(FormEvents.Settled())
		},
		subscriptions: ({ props, model }) => [
			model.open &&
				!model.adding &&
				Subscription.make('adding', [], () =>
					Stream.fromEffect(
						Effect.promise(() =>
							loadAdding().then((late) =>
								FormMessage.Told({ news: { adding: late?.addingOf(kit, props) } })
							)
						)
					)
				),
			model.seen.tries > 0 &&
				Subscription.make('at once', model.seen.tries, () =>
					Stream.succeed(FormMessage.Submitted({ keeps: false }))
				),
			model.seen.tries > 0 && model.run._tag === 'Sending' && warnBeforeClosing,
			...(hangs?.steps(model, (learned) => FormMessage.Weighed({ learned })) ?? []),
			...((model.open && !model.saved && files?.running(viewOf(model).open, model)) || []).map(
				({ id, states }) =>
					Subscription.make('upload', id, () =>
						Stream.map(states, (state) => FormMessage.Moved({ id, state }))
					)
			),
			model.run._tag === 'Sending' &&
				Subscription.make('late', [], () =>
					Stream.map(lateAnswer, (late) => FormMessage.WaitedForAnswer({ late }))
				)
		],
		view: (h, model) => {
			const { open, seen, row, newest, now, help, clipped, notes, again, answer, adding } = model;
			const view = viewOf(model);
			const { action, entries, absent, found, access, open: openEntries, changed, lost } = view;
			const problems: readonly Problem[] = [...view.losses, ...model.problems];
			const alone = valuesOf(Option.getOrUndefined(AsyncResult.value(h.queries.available)) ?? {});
			const { secrets } =
				[
					newest,
					Option.getOrUndefined(AsyncResult.value(h.queries.found)),
					alone[action?.actionName ?? ''] as Pick<AnyRow, 'secrets'> | undefined
				].find((each) => each?.secrets) ?? {};
			const run = runOf(model);
			const busy = run._tag !== 'Idle' && run._tag !== 'Lacking';
			const framed = isForm(action);
			const asked = hangs?.askedOf(h, model);
			const { nested } = h.props;
			const own = action ? kit.shapeOf(action) : 'dialog';
			const shape = nested && own === 'page' ? 'panel' : own;
			const paged = !look && shape === 'page';
			const linked = linking(model);
			const hidden = ownEnd(model);
			const isSeen = (entry: Entry) =>
				access.get(entry.field.id) !== 'hidden' && !isLeftOut(model, entry);
			const visible = entries.filter(
				(entry) => entry.field.id !== hidden && (lost.includes(entry.field.id) || isSeen(entry))
			);
			const staysEmpty = rule?.emptiedBy(absent.filter(isSeen));
			const sections = action ? sectionsOn(resource, action) : [];
			const shown = paged ? sections : sections.filter(hasCondition);
			const groups = grouped(shown, visible, ownerOf, staysEmpty).flatMap((group) =>
				paged && !group.section ? withoutLines(group) : [group]
			);
			const inOrder = groups.flatMap(({ items }) => items);
			const firstOpen = inOrder.findIndex(({ field: { id } }) => access.get(id) === 'open');
			const locked = visible.filter(
				({ field: { id } }) => access.get(id) !== 'open' && !lost.includes(id)
			);
			const drafts = { ...model.drafts, ...draftsOf(locked, newest), ...view.used?.copied };
			const stored = newest ? labelsOf(newest) : {};
			const labels = {
				...model.labels,
				...Object.fromEntries(locked.map(({ field: { id } }) => [id, stored[id]]))
			};

			const languages = languagesIn([
				...entries,
				...entries.flatMap(({ lines }) => lines?.inner ?? [])
			]);
			const listed = openEntries.flatMap(({ field: { id }, lines }) =>
				lines ? [lines.counts(model.drafts[id] ?? '', model.base.drafts[id] ?? '')] : []
			);
			const inGrid = paged || languages.length > 0;
			const isSwitched = needsSwitch(languages);
			const { code: shownLanguage = '' } =
				languages.find(({ code }) => code === model.language) ?? languages[0] ?? {};
			const lacking = lackingIn(openEntries, model.drafts).map(({ field }) => field);
			const isRefused = ({ field }: Entry) =>
				problems.some(({ inputs }) => inputs.includes(field.id));
			const refusedEntries = inOrder.filter(isRefused);
			const refused = refusedEntries.map(({ field }) => field);
			const hasLinks = paged && groups.length > (listed.length > 0 ? 1 : 2);
			const hasBox = !answer && asked?.box !== undefined;
			const startsBelow = firstOpen > 0 || (paged ? hasLinks || isSwitched : hasBox);
			const first = startsBelow ? inOrder[firstOpen] : undefined;

			const problemsAt = (items: readonly Entry[]) =>
				items.reduce((sum, { field: { id }, lines }) => {
					const told = problems.filter(({ inputs }) => inputs.includes(id)).length;
					return sum + (lines ? told : Math.min(told, 1));
				}, 0);

			const isUnused = (entry: Entry, section: Section | undefined) =>
				section !== undefined &&
				!(ownerOf(entry) in section.when) &&
				!isInUse(section, found.values) &&
				!changed.includes(entry.field.id) &&
				!isRefused(entry);

			const toldIn = (input: string) =>
				problems.flatMap(({ inputs, keys = [], message, by }) =>
					inputs.includes(input)
						? keys.map((key) => ({
								key,
								text: message,
								clash:
									by === undefined
										? undefined
										: { by, value: valueAt(model.base.drafts[input] ?? '', key) ?? null }
							}))
						: []
				);

			const onMoved = (id: string, state: UploadState) => FormMessage.Moved({ id, state });
			const tell = (news: News) => FormMessage.Told({ news });
			const typedFrom =
				(input: string) =>
				(draft: string, label = '', upload?: Starts) =>
					FormMessage.Typed({ input, draft, label, upload });

			const keptAt = (input: string) => (keys: readonly string[]) =>
				FormMessage.KeptMine({ inputs: [input], keys, focus: '' });

			const clashAt = ({ field }: Entry, { inputs, by = '', message }: Problem) => {
				const { id, kind, language } = field;
				const focus = h.id(id);
				const isAlone =
					inputs.length === 1 &&
					by !== '' &&
					message.startsWith(by) &&
					!WITHOUT_SHORT_TEXT.includes(kind);
				const shownIn = (texts: Drafts, names: Drafts) =>
					isAlone ? field.textOf(texts[id] ?? '', names[id]) || 'empty' : undefined;
				const sides = {
					theirs: shownIn(model.base.drafts, model.base.labels),
					mine: shownIn(drafts, labels as Drafts),
					isBoth: kind === 'relations'
				};
				const on = {
					theirs: FormMessage.TookTheirs({ inputs, focus }),
					mine: FormMessage.KeptMine({ inputs, keys: null, focus })
				};
				const what = inLanguage(wholeTitleOf(field).toLowerCase(), language);
				const isAsked =
					inputs[0] === id && !busy && inputs.some((input) => changed.includes(input));
				return { by, text: message, choices: isAsked ? clashChoices(sides, 'Keep', on, what) : [] };
			};

			const linesOf = (entry: Entry, isAlone: boolean, isLocked: boolean) => {
				const { field, lines } = entry;
				const { id } = field;
				const draft = drafts[id] ?? '';
				if (lines === undefined) return undefined;
				if (isLocked) {
					const error = lost.includes(id) ? NO_LONGER : undefined;
					const shown = { id: h.id(id), named: !isAlone, draft, label: labels[id] ?? '' };
					return lines.show(h, { ...shown, help: help[id], error });
				}
				return lines.draw(
					h,
					{
						id: h.id(id),
						form: formOf(model),
						named: !isAlone,
						help: help[id],
						draft,
						before: model.base.drafts[id] ?? '',
						label: labels[id] ?? '',
						language: isSwitched ? shownLanguage : '',
						busy,
						autofocus: !paged && entry === first,
						leads: refusedEntries[0] === entry,
						problems,
						went: model.went,
						uploads: model.files.uploads,
						record: row?.record.id ?? null,
						adding
					},
					typedFrom(id),
					onMoved,
					keptAt(id)
				);
			};

			const inputOf = (
				entry: Entry,
				section: Section | undefined,
				isAlone: boolean
			): View.Content<FormMessage, ReadChoices | AsksSource> => {
				const { field, optional } = entry;
				const { id, language, size } = field;
				const isLost = lost.includes(id);
				const isShut = field.kind === 'secret' && secrets?.closed === true;
				const isLocked = access.get(id) !== 'open' || isUnused(entry, section) || isShut;
				const lines = linesOf(entry, isAlone, isLocked);
				if (lines) return h.div.key(id).class('grid min-w-0 xl:col-span-full').children(lines);
				const problem = isLost
					? { inputs: [id], message: NO_LONGER }
					: problems.find(({ inputs, keys }) => !keys && inputs.includes(id));
				const [noted] = problem?.inputs ?? [];
				const clash = problem && problem.by !== undefined ? clashAt(entry, problem) : undefined;
				const about = {
					id: h.id(id),
					form: formOf(model),
					optional,
					busy,
					autofocus: !paged && entry === first,
					help: isLost ? undefined : isShut ? NO_KEY : help[id],
					clips: clipped.includes(id),
					reserved: isLost ? undefined : notes[id],
					error: clash ? undefined : problem?.message,
					repeats: noted !== id,
					clash,
					...(problem && nested?.about(id, drafts[id], busy, tell))
				};
				const input =
					files && field.kind === 'file' && !isLocked
						? files.draw(h, {
								...about,
								field,
								at: id,
								draft: drafts[id],
								before: model.base.drafts[id],
								uploads: model.files.uploads,
								record: row?.record.id ?? null,
								onChange: typedFrom(id),
								onMoved
							})
						: field.input(h, {
								...about,
								drafts: rule?.draftsFor(entry, drafts, view) ?? drafts,
								record: recordOf(model, view),
								label: labels[id],
								missing: lacking.includes(field),
								readOnly: isLocked,
								keeps: entry.mayBeLeftOut && row !== null,
								invalid: problem !== undefined && !clash,
								told: toldIn(id),
								onKept: keptAt(id),
								...otherAt(model, id),
								onChange: typedFrom(id),
								onOpen: () => FormMessage.OpenedChoices(),
								...adding?.at(id, field, drafts[id])
							});
				return look || !inGrid
					? input
					: h.div
							.key(id)
							.class(
								cn(
									'grid min-w-0',
									(language ? isSwitched : size !== 'short') && 'xl:col-span-full',
									!isSwitched && language?.code === shownLanguage && 'xl:col-start-1'
								)
							)
							.attr(
								'hidden',
								isSwitched && language && language.code !== shownLanguage ? '' : undefined
							)
							.children(input);
			};

			const inputsOf = (items: readonly Entry[], section: Section | undefined) =>
				inLineGroups(items).flatMap((group) => {
					const [first] = group;
					const inputs = group.map((entry) => inputOf(entry, section, items.length === 1));
					return isLine(first.field)
						? LineGroup(h, { id: h.id(ownerOf(first)), first, grid: inGrid ? GRID : STACK }, inputs)
						: inputs;
				});

			const totalOf = ([entry, ...others]: readonly Entry[]) =>
				entry?.lines &&
				others.length === 0 &&
				h.span
					.class('pl-2 text-sm font-normal text-muted-foreground tabular-nums')
					.children(String(entry.lines.total(drafts[entry.field.id] ?? '')));

			const useOf = (section: Section | undefined, items: readonly Entry[]) =>
				section !== undefined &&
				section.otherwise !== '' &&
				(rule?.NoneInUse ?? NotInUse)(
					h,
					section.otherwise,
					items.length > 0 && isInUse(section, found.values)
				);

			const bodyOf = (): View.Children<FormMessage, ReadChoices | Scope.Scope | AsksSource> => [
				seen.many && chosenRecords(h, seen.many, noun),
				asked?.box,
				inOrder.length > 0 &&
					(paged
						? h.div
								.ref(Fields)
								.class('divide-y')
								.onMount(ArriveAtPlace(first ? { first: h.id(first.field.id) } : {}))
								.children(
									groups.map(({ id, title, items, section }) =>
										h.section
											.key(id)
											.class(GROUP)
											.attrs({ 'data-place': id, 'aria-labelledby': h.id(`group-${id}`) })
											.children(
												h.div
													.class(
														'flex flex-wrap items-baseline gap-x-3 gap-y-1 xl:sticky xl:top-17 xl:flex-col xl:self-start'
													)
													.children(
														h.h2
															.id(h.id(`group-${id}`))
															.class(GROUP_TITLE)
															.children(title, totalOf(items)),
														useOf(section, items)
													),
												items.length > 0 && h.div.class(GRID).children(inputsOf(items, section))
											)
									)
								)
						: h.div
								.ref(Fields)
								.class('flex flex-col gap-6')
								.children(
									groups.map(({ id, title, items, section }) => {
										const inputs = h.div
											.class(inGrid ? GRID : STACK)
											.children(inputsOf(items, section));
										return section === undefined
											? inputs.key(id)
											: h.section
													.key(id)
													.class('flex flex-col gap-5 border-t pt-6 first:border-t-0 first:pt-0')
													.attr('aria-labelledby', h.id(`group-${id}`))
													.children(
														h.div.class('flex flex-col gap-1').children(
															h.h3
																.id(h.id(`group-${id}`))
																.class(GROUP_TITLE)
																.children(title),
															useOf(section, items)
														),
														items.length > 0 && inputs
													);
									})
								)),
				rule?.Appeared(h, kit, model.appeared)
			];
			const removed = model.run._tag === 'Refused' && now === null && row !== null;
			const status: View.Children<FormMessage, never> = [
				!framed &&
					row !== null &&
					(removed
						? Badge(h, { variant: 'secondary' }).children('Removed')
						: kit.isArchived({ ...newest?.record, ...now })
							? Badge(h, { variant: 'secondary' }).children('Archived')
							: newest &&
								kit.badgeOf(h, { ...newest, record: { ...newest.record, ...now } }, seen.person))
			];
			const another =
				action === kit.create &&
				framed &&
				!nested &&
				Checkbox(h, {
					label: 'Create another',
					checked: again,
					readonly: busy,
					onToggle: ({ checked }) => FormMessage.ToggledAgain({ again: checked })
				});
			const amount =
				listed.reduce((sum, { amount }) => sum + amount, 0) +
				openEntries.filter(({ field, lines }) => !lines && changed.includes(field.id)).length;
			const onWay = files?.way(h, openEntries, model);
			const unsaved =
				framed &&
				h.p
					.key('unsaved')
					.class('text-muted-foreground tabular-nums')
					.attr('role', 'status')
					.children(
						amount === 0
							? model.kept
								? lost.length > 0
									? 'Everything else is saved'
									: 'All changes saved'
								: 'No unsaved changes'
							: `${amount} unsaved ${amount === 1 ? 'change' : 'changes'}`,
						listed
							.filter(({ text }) => text !== '')
							.map(({ text }) => h.span.key(text).class('block').children(text))
					);
			const refusedNote =
				refused.length > 0 &&
				RefusedNote(
					h,
					refusedEntries.flatMap(({ field, lines }) => {
						const { id, language } = field;
						const goTo = (key: string | null, code = language?.code) =>
							FormMessage.WentTo({ language: code, focus: h.id(id), key });
						if (!lines)
							return [{ id, name: inLanguage(wholeTitleOf(field), language), goTo: goTo(null) }];
						return lines
							.placesIn(model.drafts[id] ?? '', problems)
							.map(({ key, name }) => ({ id: `${id} ${key}`, name, goTo: goTo(key) }));
					})
				);
			const missingNote = MissingNote(h, {
				languages,
				fields: openEntries.map(({ field }) => field),
				missing: lacking
			});
			const text = seen.copied
				? `Copy of ${kit.titleOf(seen.copied, seen.person)}`
				: framed || !action || seen.many
					? ''
					: kit.textOf(action, row, seen.person);

			const only = answer?.values.length === 1 ? answer.values[0] : undefined;
			const surface = (look?.Frame ?? Surface)(h, {
				props: {
					open:
						open &&
						(seen.tries === 0 ||
							answer !== null ||
							run._tag === 'Refused' ||
							run._tag === 'Lacking'),
					shape,
					docks: seen.docks && languages.length === 0,
					wide: languages.length > 0,
					framed,
					title: answer?.title ?? titleOf(model),
					text: answer?.text ?? text,
					answered: answer !== null,
					submit: !action
						? ''
						: seen.many
							? submitOfMany(action, noun, seen.many.count)
							: (linked?.submitOf(action, model) ?? submitOf(action)),
					keeps: paged && action === kit.update && action?.saves !== undefined,
					creates: action === kit.create && !adding?.covers,
					dismiss: !action
						? 'Cancel'
						: seen.many
							? dismissOfMany(action, noun, seen.many.count)
							: action.dismiss,
					danger: action?.danger ?? false,
					dirty: isDirty(model),
					saved: model.saved && !nested,
					late: model.late && !model.saved,
					waits: model.submits,
					anchor: h.props.anchor,
					nested: !!nested,
					who: h.props.who,
					run,
					startsAt: hasBox && firstOpen < 0 ? 'dismiss' : undefined,
					...(!answer && asked?.props)
				},
				onEmit: {
					Placed: () => FormMessage.Placed(),
					Asked: () => FormMessage.AskedToLeave(),
					Submitted: ({ keeps }) => FormMessage.Submitted({ keeps }),
					Closed: ({ leaving }) => FormMessage.Closed({ leaving }),
					Released: () => FormMessage.Released(),
					Settled: () => FormMessage.Settled()
				},
				slots: answer
					? {
							status: [],
							bar: [],
							aside: [],
							body: [
								answer.values.length > 0 && answerOf(h, answer.values, paged),
								answer.link &&
									h.div.class('flex').children(
										Anchor(h, answer.link)
											.class(buttonClass({ variant: 'outline', size: 'default', class: 'flex-1' }))
											.children(anchorLabel(h, answer.link.title, answer.link))
									)
							],
							copy: [
								only &&
									CopyButton(h, {
										props: {
											text: only.value,
											label: copyLabel(only.label),
											named: true,
											class: 'max-md:min-w-[calc(50%-0.25rem)]'
										}
									})
							]
						}
					: {
							copy: [],
							status,
							body: look
								? look.bodyOf(h, {
										model,
										entries: visible,
										isOpen: (id) => access.get(id) === 'open',
										busy,
										idOf: (id) => h.id(id),
										inputOf: (entry) => inputOf(entry, undefined, false),
										onTyped: (typed, also) =>
											FormMessage.Typed({ ...typed, upload: undefined, also })
									})
								: bodyOf(),
							bar: [
								hasLinks &&
									PlaceLinks(h, {
										props: {
											label: 'Groups',
											marks: true,
											places: groups.map(({ id, title, items }) => ({
												id,
												title,
												problems: problemsAt(items)
											}))
										}
									}),
								isSwitched &&
									lateSwitch()?.LanguageSwitch(h, {
										id: h.id('language'),
										languages,
										shown: shownLanguage,
										missing: lacking,
										refused,
										onPick: (language) => FormMessage.PickedLanguage({ language })
									})
							],
							aside: linked
								? [refusedNote]
								: languages.length === 0 && listed.length === 0 && !onWay
									? [another || unsaved]
									: [
											h.div
												.class('flex min-w-0 flex-[1_1_20rem] flex-col')
												.children(
													another
														? [another, onWay, refusedNote || (languages.length > 0 && missingNote)]
														: [
																refusedNote || unsaved,
																refusedNote && listed.length > 0 && unsaved,
																onWay,
																languages.length > 0 && missingNote
															]
												)
										]
						}
			});
			return h.div
				.class('contents')
				.children(surface, open && adding?.drawn(h, model, typedFrom, tell));
		}
	});
};
