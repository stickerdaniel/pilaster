import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Command, Component, Query } from 'effect/ui';

export const Choice = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	note: Schema.optionalKey(Schema.String),
	taken: Schema.optionalKey(Schema.Boolean),
	detail: Schema.optionalKey(Schema.String),
	brings: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json))
});

export const Choices = Schema.Struct({
	entries: Schema.Array(Choice),
	complete: Schema.Boolean
});
export type Choices = typeof Choices.Type;

export class ChoicesUnread extends Schema.TaggedError<ChoicesUnread>()('ChoicesUnread', {
	refused: Schema.Boolean
}) {}

export const isRefused = (result: AsyncResult.AsyncResult<unknown, ChoicesUnread>) =>
	Option.exists(AsyncResult.error(result), ({ refused }) => refused);

export const Follows = Schema.Record(Schema.String, Schema.Json);

export class ReadChoices extends Query.Service<ReadChoices>()('fields/ReadChoices', {
	args: {
		resource: Schema.String,
		form: Schema.optional(Schema.String),
		field: Schema.String,
		search: Schema.String,
		follows: Schema.optional(Follows),
		other: Schema.optionalKey(Schema.String),
		chosen: Schema.optionalKey(Schema.String)
	},
	success: Choices,
	error: ChoicesUnread,
	staleTime: 0,
	refetchInterval: (result) =>
		AsyncResult.isFailure(result) && !isRefused(result) ? '2 seconds' : undefined
}) {}

export const ReadAgain = Command.make(
	'ReadAgain',
	{ args: { asked: ReadChoices.args } },
	({ asked }) => Effect.as(ReadChoices.invalidate(asked), Component.noop)
);

export const UNTOLD: Choices = { entries: [], complete: false };
export const NONE: Choices = { entries: [], complete: true };

type Named = Pick<typeof Choice.Type, 'id' | 'label'>;
const NOTHING: Named = { id: '', label: '' };

const fitting = (own: Named, draft: Named, ask: (chosen?: string) => Choices | undefined) => {
	for (const each of [own, draft]) {
		if (each.id === '') continue;
		const answer = ask(each.id);
		if (!answer) return undefined;
		const held = answer.entries.find(({ id }) => id === each.id);
		if (held) return held;
		if (each === own && !answer.complete) return own;
	}
	const rest = ask();
	const [only, ...others] = rest?.entries ?? [];
	return rest && (only && rest.complete && others.length === 0 ? only : NOTHING);
};

interface Followers {
	readonly [id: string]: { readonly id: string; readonly follows: readonly string[] };
}

export const followersOf = (fields: Followers, changed: string) =>
	Object.values(fields).flatMap(({ id, follows }) => (follows.includes(changed) ? [id] : []));

export const emptiedBy = (
	fields: Readonly<Record<string, Followers[string] & { readonly offered?: boolean | undefined }>>,
	changed: string
) =>
	Object.fromEntries(
		followersOf(fields, changed).flatMap((id) => (fields[id]?.offered ? [] : [[id, '']]))
	);

interface Fitting {
	readonly drafts: Readonly<Record<string, string>>;
	readonly labels: Readonly<Record<string, string>>;
	readonly waiting: readonly string[];
	readonly fallen: Readonly<Record<string, Named>>;
}

export const fitted = (
	fields: Followers,
	{ drafts, labels, waiting, fallen }: Fitting,
	choicesOf: (id: string, drafts: Fitting['drafts'], chosen?: string) => Choices | undefined
): Fitting => {
	for (const id of waiting) {
		const draft = { id: drafts[id] ?? '', label: labels[id] ?? '' };
		const own = fallen[id] ?? draft;
		const fits = fitting(own, draft, (chosen) => choicesOf(id, drafts, chosen));
		if (!fits) continue;
		const others = waiting.filter((other) => other !== id);
		const isSame = fits.id === draft.id;
		return fitted(
			fields,
			{
				drafts: { ...drafts, [id]: fits.id },
				labels: { ...labels, [id]: fits.label },
				waiting: isSame ? others : [...others, ...followersOf(fields, id)],
				fallen: fits.id === own.id ? Struct.omit(fallen, [id]) : { ...fallen, [id]: own }
			},
			choicesOf
		);
	}
	return { drafts, labels, waiting, fallen };
};
