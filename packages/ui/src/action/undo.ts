import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import { Command, Subscription, UiSchema, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	lastingToast,
	stayedToast,
	successToast,
	ToastProvider,
	undoToast,
	waitingToast
} from '#repo/components/internal';
import {
	chosenIn,
	copiedFrom,
	differencesIn,
	inLanguage,
	mergedInto,
	namesIn,
	ownerOf,
	partsHeldIn,
	pathOfPart,
	refusalText,
	spread,
	useIn,
	type AnyAction
} from '#repo/core/internal';
import { SAVED } from '../cells/cells.ts';
import { draftsOf, entriesOf, ownProblemsIn, wholeTitleOf } from '../pages/entries.ts';
import { Before, labelsOf, valuesOf, type AnyRow, type Kit, type Values } from '../pages/kit.ts';
import { refusalOn } from '../pages/refusals.ts';
import { revisionIn, SavedChange } from '../pages/saved.ts';
import { Attempt } from '../resource/resource-queries.ts';
import { lateAnswer } from './late-answer.ts';
import { NO_ANSWER_YET, UNANSWERED } from './surface.ts';
import { warnBeforeClosing } from './warn-before-closing.ts';

type Answer = Kit['queries']['Answer']['Type'];
const Answer = Schema.Unknown as unknown as Schema.Codec<Answer, unknown>;

export const Back = Schema.Struct({ turn: Schema.Int, change: SavedChange, before: Before });
export type Back = typeof Back.Type;

const Job = Schema.Struct({
	...Back.fields,
	toast: Schema.Int,
	stands: Schema.Literals(['offered', 'sending', 'unanswered', 'refused']),
	attempt: Schema.NullOr(Attempt)
});
type Job = typeof Job.Type;

const SHORT = 40;
const undoing = ({ says }: Before) => `Undo of: ${says.replace(/\.$/, '')}.`;
const STAYS = 'The change stays';
const own = (turn: number) => SAVED - turn;
const heldToast = (id: string) => ({ _tag: 'RequestedUpdate' as const, id, timeout: 0 });

const fieldAt = (kit: Kit, path: string) => {
	const { fields } = kit.resource.schema;
	const field = kit.field(ownerOf(fields, path));
	return field.texts.find(({ id }) => id === path) ?? field;
};

const titleAt = (kit: Kit, path: string) => {
	const field = fieldAt(kit, path);
	return inLanguage(wholeTitleOf(field), field.language);
};

const isListed = (kit: Kit, id: string) =>
	kit.field(id).parts !== undefined || kit.field(id).kind === 'entries';

const textAt = (kit: Kit, path: string, values: Values, labels: object) => {
	const { fields } = kit.resource.schema;
	const owner = ownerOf(fields, path);
	const value = spread(fields, values)[path];
	if (Array.isArray(value) || isListed(kit, owner)) return undefined;
	const label = labelsOf({ labels } as Pick<AnyRow, 'labels'>)[owner];
	const text = fieldAt(kit, path).text({ value: value as never, label });
	return text.length > SHORT || text.includes('\n') ? undefined : text || 'empty';
};

const derivesOf = ({ resource }: Kit) => useIn(resource.schema).derives;

const ownersOf = (kit: Kit, { changed }: Before) => [
	...new Set(changed.map((path) => ownerOf(kit.resource.schema.fields, path)))
];

const hasCopied = (kit: Kit, owners: readonly string[]) =>
	Object.keys(derivesOf(kit)).some((copy) =>
		owners.includes(copiedFrom(kit.resource.schema, copy)?.[0] ?? '')
	);

const formerIn = (kit: Kit, { row, changed }: Before): Values => {
	const { fields } = kit.resource.schema;
	const values = valuesOf(row.record);
	const texts = spread(fields, values);
	const former: Record<string, unknown> = {};
	for (const path of changed) {
		const owner = ownerOf(fields, path);
		const code = path.slice(owner.length + 1);
		former[owner] =
			owner === path || isListed(kit, owner)
				? values[owner]
				: { ...valuesOf(former[owner] ?? {}), [code]: texts[path] ?? '' };
	}
	return former;
};

const linkedAgain = (kit: Kit, { row, says }: Before) => {
	const { create, resource } = kit;
	const { between = [] } = resource;
	if (!create || (row.withheld ?? []).length > 0) return undefined;
	const stored = valuesOf(row.record);
	const ends: Values = Object.fromEntries(between.map((id) => [id, [stored[id]]]));
	const typed = { ...stored, ...ends };
	return { action: create as AnyAction, record: null, typed, says, lasting: undefined };
};

const isWhole = (kit: Kit, { changed }: Before, stored: Values, saved: Values, id: string) => {
	if (!isListed(kit, id)) return true;
	const { fields } = kit.resource.schema;
	const made = differencesIn(Struct.pick(fields, [id]), stored, saved);
	return made.length === changed.filter((path) => ownerOf(fields, path) === id).length;
};

export const undoFrom = (kit: Kit, { change, before }: Pick<Back, 'change' | 'before'>) => {
	if (before.isUnlinked)
		return Object.keys(derivesOf(kit)).length > 0 ? undefined : linkedAgain(kit, before);
	const { row, says } = before;
	const { resource, update } = kit;
	const owners = ownersOf(kit, before);
	if (hasCopied(kit, owners)) return undefined;
	const stored = valuesOf(row.record);
	const lasting = kit.lastingIn(owners, stored);
	if (lasting !== '') return { lasting };
	const sent = mergedInto(resource.schema.fields, stored, change.record ?? {});
	const withheld: readonly string[] = row.withheld ?? [];
	const revision = revisionIn(resource, stored);
	const isKnown = (id: string) =>
		stored[id] !== undefined && !withheld.includes(id) && isWhole(kit, before, stored, sent, id);
	if (!update || revision === undefined || owners.length === 0 || !owners.every(isKnown))
		return undefined;
	const record = {
		...stored,
		...Struct.pick(sent, owners),
		[revision]: sent[revision]
	} as AnyRow['record'];
	return { action: update as AnyAction, record, typed: formerIn(kit, before), says };
};

const doneText = (kit: Kit, person: string, { before }: Job) => {
	const { row, changed, isUnlinked } = before;
	const { fields } = kit.resource.schema;
	const title = kit.titleOf(row, person);
	if (isUnlinked) return `${title} is back`;
	const paths = [
		...new Set(
			changed.map((path) => {
				const owner = ownerOf(fields, path);
				return isListed(kit, owner) ? owner : path;
			})
		)
	];
	const [path = '', ...others] = paths;
	if (others.length > 0) return `${paths.length} values of ${title} are back`;
	const { parts } = kit.field(path);
	const held = parts ? partsHeldIn(valuesOf(row.record)[path]) : [];
	const part = held.find(({ id }) => changed.includes(pathOfPart(path, id)));
	const name = valuesOf(part ?? {})[parts?.title ?? ''];
	if (typeof name === 'string' && changed.length === 1) return `${name} is back`;
	if (isListed(kit, path)) return `${titleAt(kit, path)}: the former values are back`;
	const text = textAt(kit, path, valuesOf(row.record), row.labels);
	return text === undefined
		? `${titleAt(kit, path)}: the former value is back`
		: `${titleAt(kit, path)} is ${text} again`;
};

const refusedText = (
	kit: Kit,
	person: string,
	{ before, change }: Job,
	answer: Exclude<Answer, { readonly _tag: 'Saved' | 'Unanswered' }>
): readonly [title: string, text: string] => {
	const { row, changed } = before;
	const offer = undoFrom(kit, { before, change });
	const { one } = kit.noun;
	const isLinked =
		answer._tag === 'Refused' &&
		(answer.rejection as { readonly _tag: string })._tag === 'LinkExists';
	if (isLinked) return ['Somebody linked them again', 'Their link stays as it is.'];
	if (answer._tag === 'Denied') return [STAYS, `You can no longer change this ${one}.`];
	if (!offer?.action) return [STAYS, 'The server does not accept the former value.'];
	const { action, record } = offer;
	const newest = {
		...row,
		record: record ?? row.record,
		labels: { ...row.labels, ...change.labels }
	} as AnyRow;
	const entries = entriesOf(kit, action, record && row.record);
	const staysAt = ([path = '', ...others]: readonly string[], { record, labels }: AnyRow) => {
		const isOne = others.length === 0 && path !== '';
		const text = isOne ? textAt(kit, path, valuesOf(record), labels) : undefined;
		return text === undefined ? STAYS : `${titleAt(kit, path)} stays ${text}`;
	};
	if (answer._tag === 'Invalid') {
		const { inputs } = answer;
		const own = ownProblemsIn(entries, draftsOf(entries, row));
		const reasons = inputs.map(({ input, message = fieldAt(kit, input).invalid }) => {
			const said = own.find((problem) => problem.inputs.includes(input))?.message ?? message;
			return inputs.length === 1 ? said : `${titleAt(kit, input)}: ${said}`;
		});
		return [
			staysAt(
				inputs.map(({ input }) => input),
				newest
			),
			reasons.join(' ')
		];
	}
	const { rejection } = answer;
	const typed = { drafts: draftsOf(entries, row), labels: labelsOf(row) };
	const { refused, told, now } = refusalOn(
		kit,
		action,
		{ person, row, newest, open: entries, typed },
		answer
	);
	const paths = told.flatMap(({ at }) => at);
	const [path = ''] = paths;
	if (refused._tag === 'ChangedMeanwhile') {
		const isAlone = changed.length === 1;
		const says = told.map(({ at: [path = ''], by = 'Somebody' }) =>
			isAlone ? `${by} changed it meanwhile.` : `${by} changed ${titleAt(kit, path)} meanwhile.`
		);
		const isSeen = now !== null && path in spread(kit.resource.schema.fields, valuesOf(now));
		const title =
			isAlone && isSeen
				? staysAt(paths, { ...newest, record: now, labels: answer.labels } as AnyRow)
				: STAYS;
		return [title, [...new Set(says)].join(' ')];
	}
	if (refused._tag === 'FieldClosed') return [STAYS, `${titleAt(kit, path)} is closed to you now.`];
	if (refused._tag === 'ReferenceRefused') {
		const names = chosenIn(rejection).map(({ field, id, isRemoved, unfit }) => {
			if (unfit?.sent === false) return refusalText(action, rejection as never).text;
			const name =
				told.find(({ at }) => at.includes(field)) && nameOf(kit, field, id, [row, newest]);
			return `${name ?? id} can no longer be ${isRemoved ? 'removed' : 'chosen'}.`;
		});
		return [staysAt(paths, newest), names.join(' ')];
	}
	return [STAYS, told.map(({ message }) => message).join(' ')];
};

const nameOf = (kit: Kit, field: string, id: string, rows: readonly AnyRow[]) => {
	const named = rows.flatMap((row) => {
		const [value, label] = [valuesOf(row.record)[field], labelsOf(row)[field]];
		if (Array.isArray(value)) return namesIn(label).get(id) ?? [];
		return value === id ? kit.field(field).text({ value: id as never, label }) : [];
	});
	return named[0];
};

export const undoesWith = (kitOf: (resource: string) => Kit | undefined) => {
	const Message = UiSchema.TaggedEnum({
		Followed: {},
		WaitedForAnswer: { turn: Schema.Int },
		Answered: { turn: Schema.Int, answer: Answer }
	});
	type Message = typeof Message.Type;
	const Events = UiSchema.TaggedEnum({
		Saved: { change: SavedChange },
		Over: { turn: Schema.Int },
		Opened: { resource: Schema.String, id: Schema.String }
	});
	type Events = typeof Events.Type;
	const Props = Schema.Struct({
		person: Schema.String,
		back: Schema.NullOr(Back),
		pressed: Schema.Struct({ count: Schema.Int, turn: Schema.Int }),
		page: Schema.NullOr(Schema.Struct({ resource: Schema.String, id: Schema.String }))
	});
	const Model = Schema.Struct({
		seen: Schema.Int,
		pressed: Schema.Int,
		jobs: Schema.Array(Job)
	});
	type Model = typeof Model.Type;
	type Step = Component.Update<Model, Message, Events, typeof Props.Type>;

	const send = (kit: Kit, job: Job) => {
		const offer = undoFrom(kit, job);
		return offer?.action
			? [
					kit.queries.RunAction.make({
						action: offer.action.actionName,
						record: offer.record,
						typed: offer.typed,
						attempt: job.attempt,
						form: 'undo'
					}).pipe(
						Command.map((answer) => Message.Answered({ turn: job.turn, answer: answer as Answer }))
					)
				]
			: [];
	};

	const withJob = (model: Model, job: Job): Model => ({
		...model,
		jobs: model.jobs.map((each) => (each.turn === job.turn ? job : each))
	});
	const without = (model: Model, { turn }: Pick<Job, 'turn'>): Model => ({
		...model,
		jobs: model.jobs.filter((each) => each.turn !== turn)
	});

	const press = (step: ReturnType<Step['set']>, model: Model, turn: number) => {
		const job = model.jobs.find((each) => each.turn === turn);
		const kit = job && kitOf(job.change.resource);
		if (!job || !kit || job.stands === 'sending') return step.set(model);
		if (job.stands === 'refused')
			return step
				.set(without(model, job))
				.send(ToastProvider, { _tag: 'RequestedClose', id: String(job.toast) })
				.emit(Events.Opened(Struct.pick(job.change, ['resource', 'id'])));
		const sent = step.set(withJob(model, { ...job, stands: 'sending' })).run(...send(kit, job));
		const isAgain = job.stands === 'unanswered';
		return sent.send(ToastProvider, isAgain ? waiting(job) : heldToast(String(job.toast)));
	};

	const waiting = ({ toast, before }: Job) => {
		const [title, text] = NO_ANSWER_YET;
		return waitingToast(String(toast), title, `${undoing(before)} ${text}`, true);
	};

	const follow = ($: Step) => {
		const { back, pressed } = $.props;
		const jobs = $.model.jobs.flatMap((job) => {
			if (job.turn === back?.turn || job.toast !== SAVED) return [job];
			return job.stands === 'offered' ? [] : [{ ...job, toast: own(job.turn) }];
		});
		const model = { ...$.model, jobs, pressed: pressed.count };
		const isPressed = pressed.count > $.model.pressed;
		const then = (model: Model) =>
			isPressed ? press($.set(model), model, pressed.turn) : $.set(model);
		if (!back || back.turn <= model.seen) return then(model);
		const kit = kitOf(back.change.resource);
		const offer = kit && undoFrom(kit, back);
		const seen = { ...model, seen: back.turn };
		const { says } = back.before;
		if (!offer) return $.set(seen).emit(Events.Over({ turn: back.turn }));
		if (offer.lasting !== undefined)
			return $.set(seen)
				.send(ToastProvider, lastingToast(String(SAVED), says, offer.lasting))
				.emit(Events.Over({ turn: back.turn }));
		const job: Job = { ...back, toast: SAVED, stands: 'offered', attempt: null };
		const next = { ...seen, jobs: [...jobs, job] };
		return then(next).send(ToastProvider, undoToast(String(SAVED), says));
	};

	const answered = ($: Step, turn: number, answer: Answer) => {
		const { model, props } = $;
		const job = model.jobs.find((each) => each.turn === turn);
		const kit = job && kitOf(job.change.resource);
		if (!job || !kit) return $.set(model);
		const { change, before, toast } = job;
		const over = Events.Over({ turn });
		if (answer._tag === 'Saved') {
			const { reply, at, sent } = answer;
			const action = undoFrom(kit, job)?.action;
			const record = action?.saves?.(reply as never, sent as never) ?? null;
			const labels = Struct.pick(
				Object.fromEntries(Object.entries(labelsOf(before.row))),
				ownersOf(kit, before)
			);
			const done = $.set(without(model, job))
				.send(ToastProvider, successToast(String(toast), doneText(kit, props.person, job)))
				.emit(over);
			return record
				? done.emit(Events.Saved({ change: { ...change, at, record: valuesOf(record), labels } }))
				: done;
		}
		const left = $.set(
			withJob(model, {
				...job,
				toast: own(turn),
				stands: answer._tag === 'Unanswered' ? 'unanswered' : 'refused',
				attempt: answer._tag === 'Unanswered' ? answer.attempt : null
			})
		).emit(over);
		const moved =
			toast === SAVED
				? left.send(ToastProvider, { _tag: 'RequestedClose', id: String(SAVED) })
				: left;
		if (answer._tag === 'Unanswered') {
			const [title, text] = UNANSWERED;
			return moved.send(
				ToastProvider,
				waitingToast(String(own(turn)), title, `${undoing(before)} ${text}`, false)
			);
		}
		const [title, text] = refusedText(kit, props.person, job, answer);
		const { resource, id } = change;
		const isHere = props.page?.resource === resource && props.page.id === id;
		const isGone =
			answer._tag === 'Refused' &&
			(answer.rejection as { readonly _tag: string })._tag === 'RecordMissing';
		const opens = !isHere && !isGone && !before.isUnlinked && kit.mayOpen(props.person, 'record');
		return moved.send(ToastProvider, stayedToast(String(own(turn)), title, text, opens));
	};

	return Html.component({
		name: 'Undoes',
		props: Props,
		model: Model,
		message: Message,
		events: Events,
		restore: false
	}).make({
		init: () => ({ seen: 0, pressed: 0, jobs: [] }),
		update: {
			Followed: follow,
			WaitedForAnswer: ($, { turn }) => {
				const job = $.model.jobs.find((each) => each.turn === turn);
				return job?.stands === 'sending'
					? $.set($.model).send(ToastProvider, waiting(job))
					: $.model;
			},
			Answered: ($, { turn, answer }) => answered($, turn, answer)
		},
		subscriptions: ({ model: { jobs }, props: { back, pressed } }) => {
			const sending = jobs.filter(({ stands }) => stands === 'sending');
			return [
				Subscription.make('follow', `${back?.turn ?? 0} ${pressed.count}`, () =>
					Stream.succeed(Message.Followed())
				),
				...sending.map(({ turn }) =>
					Subscription.make('late', turn, () =>
						Stream.map(Stream.filter(lateAnswer, Boolean), () => Message.WaitedForAnswer({ turn }))
					)
				),
				sending.length > 0 && warnBeforeClosing
			];
		},
		view: (h) => h.el('template')
	});
};
