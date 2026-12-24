import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Query } from 'effect/ui';

export const Choice = Schema.Struct({ id: Schema.String, label: Schema.String });

export const Choices = Schema.Struct({
	entries: Schema.Array(Choice),
	complete: Schema.Boolean
});
export type Choices = typeof Choices.Type;

export class ChoicesUnread extends Schema.TaggedError<ChoicesUnread>()('ChoicesUnread', {}) {}

export const Follows = Schema.Record(Schema.String, Schema.Json);

export class ReadChoices extends Query.Service<ReadChoices>()('fields/ReadChoices', {
	args: {
		resource: Schema.String,
		field: Schema.String,
		search: Schema.String,
		follows: Follows
	},
	success: Choices,
	error: ChoicesUnread,
	staleTime: 0,
	refetchInterval: (result) => (AsyncResult.isFailure(result) ? '2 seconds' : undefined)
}) {}

const fitting = (draft: string, { entries, complete }: Choices) => {
	const [first, ...others] = entries;
	const only = complete && others.length === 0 ? first?.id : undefined;
	return entries.some(({ id }) => id === draft) ? draft : (only ?? '');
};

export const followed = <Drafts extends Readonly<Record<string, string>>>(
	fields: { readonly [id in string]?: { readonly follows: readonly string[] } },
	changed: string,
	drafts: Drafts,
	choicesOf: (id: string, drafts: Drafts) => Choices
): Drafts =>
	Object.entries(drafts).reduce((current, [id, draft]) => {
		if (!fields[id]?.follows.includes(changed)) return current;
		const fits = fitting(draft, choicesOf(id, current));
		return fits === draft ? current : followed(fields, id, { ...current, [id]: fits }, choicesOf);
	}, drafts);
