import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { AnyAction } from './action.ts';

export const RunEnd = Schema.Struct({
	how: Schema.Literals(['done', 'canceled', 'stopped', 'refused', 'failed']),
	reason: Schema.NullOr(
		Schema.Union([
			Schema.TaggedStruct('RightGone', {}),
			Schema.TaggedStruct('PersonGone', {}),
			Schema.TaggedStruct('ActionGone', {}),
			Schema.TaggedStruct('ListGone', {}),
			Schema.TaggedStruct('TookTooLong', {}),
			Schema.TaggedStruct('Died', {}),
			Schema.TaggedStruct('FieldUnseen', { field: Schema.String })
		])
	)
});
export type RunEnd = typeof RunEnd.Type;

export const RunLeftOut = Schema.Struct({
	outcome: Schema.Literals(['refused', 'notNow', 'gone', 'failed', 'left']),
	text: Schema.NullOr(Schema.String),
	rejection: Schema.NullOr(Schema.Record(Schema.String, Schema.Json)),
	count: Schema.Int,
	records: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.NullOr(Schema.String) }))
});
export type RunLeftOut = typeof RunLeftOut.Type;

const RunStands = Schema.TaggedUnion({
	Waiting: { before: Schema.Int },
	Working: { done: Schema.Int, total: Schema.Int, beside: Schema.Int },
	Ended: RunEnd.fields
});

export const RunAnswer = Schema.Struct({
	resource: Schema.String,
	action: Schema.String,
	input: Schema.Json,
	stands: RunStands,
	done: Schema.Int,
	leftOut: Schema.Array(RunLeftOut),
	again: Schema.Array(Schema.String)
});
export type RunAnswer = typeof RunAnswer.Type;

export const SavedView = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	resource: Schema.String,
	search: Schema.String,
	filters: Schema.Record(Schema.String, Schema.Array(Schema.Json)),
	sort: Schema.NullOr(Schema.Struct({ by: Schema.String, descending: Schema.Boolean }))
});
export type SavedView = typeof SavedView.Type;

export type DeskChange =
	| { readonly _tag: 'Pin'; readonly entry: string; readonly before: string | null }
	| { readonly _tag: 'Unpin'; readonly entry: string }
	| { readonly _tag: 'KeepView'; readonly view: SavedView }
	| { readonly _tag: 'DropView'; readonly id: string };

export const Desk = Schema.Struct({
	pins: Schema.NullOr(Schema.Array(Schema.String)),
	views: Schema.Array(SavedView)
});
export type Desk = typeof Desk.Type;

export const OwnRun = Schema.Struct({
	id: Schema.String,
	resource: Schema.String,
	action: Schema.String,
	began: Schema.Number,
	count: Schema.NullOr(Schema.Int),
	done: Schema.Int,
	left: Schema.Int,
	stands: RunStands
});
export type OwnRun = typeof OwnRun.Type;

export const SHOWN_FOR = 75;

export type HereWord =
	| { readonly _tag: 'Reads'; readonly resource: string; readonly id: string }
	| {
			readonly _tag: 'Edits';
			readonly tab: string;
			readonly resource: string;
			readonly id: string;
			readonly hidden: boolean;
	  }
	| {
			readonly _tag: 'Left';
			readonly tab: string;
			readonly resource: string;
			readonly id: string;
	  };

export const WhoIsHere = Schema.Struct({
	others: Schema.Array(Schema.String),
	count: Schema.Int,
	editsElsewhere: Schema.Boolean
});
export type WhoIsHere = typeof WhoIsHere.Type;

export const NOBODY: WhoIsHere = { others: [], count: 0, editsElsewhere: false };

export const Pulse = Schema.Struct({
	runs: Schema.Array(OwnRun),
	desk: Schema.NullOr(Schema.Struct({ revision: Schema.String, ...Desk.fields })),
	here: Schema.optionalKey(WhoIsHere)
});
export type Pulse = typeof Pulse.Type;

export const SearchAnswer = Schema.Struct({
	groups: Schema.Array(
		Schema.Struct({
			resource: Schema.String,
			count: Schema.Int,
			hits: Schema.Array(
				Schema.Struct({
					id: Schema.String,
					title: Schema.NullOr(Schema.String),
					record: Schema.Record(Schema.String, Schema.Json),
					labels: Schema.Record(Schema.String, Schema.String)
				})
			)
		})
	),
	unanswered: Schema.Array(Schema.String)
});
export type SearchAnswer = typeof SearchAnswer.Type;

export const Chosen = Schema.Union([
	Schema.Struct({ ids: Schema.Array(Schema.String) }),
	Schema.Struct({
		search: Schema.String,
		filters: Schema.Record(Schema.String, Schema.UndefinedOr(Schema.Array(Schema.Unknown))),
		lens: Schema.optionalKey(Schema.String)
	})
]);
export type Chosen = typeof Chosen.Type;

type Failure = { readonly _tag: string };

export interface RunSource {
	readonly start: (
		action: AnyAction,
		run: { readonly id: string; readonly chosen: Chosen; readonly input: object }
	) => Effect.Effect<void, Failure>;
	readonly answer: (id: string) => Effect.Effect<RunAnswer, Failure>;
	readonly cancel: (id: string) => Effect.Effect<void, Failure>;
}

interface SearchSource {
	readonly resources: readonly string[];
	readonly find: (asked: {
		readonly term: string;
		readonly only: string | null;
	}) => Effect.Effect<SearchAnswer, Failure>;
}

export interface PanelSources {
	readonly runs?: RunSource;
	readonly search?: SearchSource;
	readonly arrange?: (
		person: string,
		changes: readonly DeskChange[]
	) => Effect.Effect<void, Failure>;
	readonly pulse?: (held: {
		readonly desk: string | null;
		readonly here?: HereWord;
	}) => Effect.Effect<Pulse, Failure>;
}

export class PanelSource extends Context.Service<PanelSource, PanelSources>()('Panel/Source') {}
