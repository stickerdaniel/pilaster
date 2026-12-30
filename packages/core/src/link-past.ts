import * as Schema from 'effect/Schema';
import { HistoryEntry } from './source.ts';

const { person, at, changes } = HistoryEntry.fields;
const Change = changes.value.fields;

export const LinkEntry = Schema.Struct({
	resource: Schema.String,
	through: Schema.String,
	what: Schema.Literals(['added', 'updated', 'removed', 'ended']),
	link: Schema.NullOr(Schema.String),
	other: Schema.NullOr(Schema.String),
	person,
	at,
	values: Schema.Array(
		Schema.Struct({ field: Change.field, part: Change.part, value: Change.after })
	),
	changes
});
export type LinkEntry = typeof LinkEntry.Type;

export const LinkPage = Schema.Struct({
	entries: Schema.Array(LinkEntry),
	next: Schema.NullOr(Schema.String)
});
export type LinkPage = typeof LinkPage.Type;
