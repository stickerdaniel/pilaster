import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Component, Query } from 'effect/ui';

export const Choice = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	note: Schema.optionalKey(Schema.String),
	taken: Schema.optionalKey(Schema.Boolean),
	detail: Schema.optionalKey(Schema.String)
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

const fitting = (
	draft: string,
	label: string,
	fallen: string,
	ask: (chosen?: string) => Choices | undefined
) => {
	for (const chosen of new Set([draft, fallen])) {
		if (chosen === '') continue;
		const answer = ask(chosen);
		if (!answer) return undefined;
		const held = answer.entries.find(({ id }) => id === chosen);
		if (held) return held;
		if (chosen === draft && !answer.complete) return { id: draft, label };
	}
	const rest = ask();
	const [only, ...others] = rest?.entries ?? [];
	const nothing = { id: '', label: '' };
	return rest && (only && rest.complete && others.length === 0 ? only : nothing);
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
	readonly fallen: Readonly<Record<string, string>>;
}

export const fitted = (
	fields: Followers,
	{ drafts, labels, waiting, fallen }: Fitting,
	choicesOf: (id: string, drafts: Fitting['drafts'], chosen?: string) => Choices | undefined
): Fitting => {
	for (const id of waiting) {
		const draft = drafts[id] ?? '';
		const fits = fitting(draft, labels[id] ?? '', fallen[id] ?? '', (chosen) =>
			choicesOf(id, drafts, chosen)
		);
		if (!fits) continue;
		const others = waiting.filter((other) => other !== id);
		const isSame = fits.id === draft;
		return fitted(
			fields,
			{
				drafts: { ...drafts, [id]: fits.id },
				labels: { ...labels, [id]: fits.label },
				waiting: isSame ? others : [...others, ...followersOf(fields, id)],
				fallen: isSame || draft === '' ? fallen : { [id]: draft, ...fallen }
			},
			choicesOf
		);
	}
	return { drafts, labels, waiting, fallen };
};
