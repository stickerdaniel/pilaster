import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { AnyAction } from './action.ts';
import type { AnyResource } from './resource.ts';

export const RunEnd = Schema.Struct({
	how: Schema.Literals(['done', 'canceled', 'stopped', 'refused', 'failed']),
	reason: Schema.NullOr(
		Schema.Union([
			Schema.TaggedStruct('RightGone', {}),
			Schema.TaggedStruct('PersonGone', {}),
			Schema.TaggedStruct('ActionGone', {}),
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

export const RunAnswer = Schema.Struct({
	resource: Schema.String,
	action: Schema.String,
	stands: Schema.TaggedUnion({
		Waiting: { before: Schema.Int },
		Working: { done: Schema.Int, total: Schema.Int, beside: Schema.Int },
		Ended: RunEnd.fields
	}),
	done: Schema.Int,
	leftOut: Schema.Array(RunLeftOut),
	again: Schema.Array(Schema.String)
});
export type RunAnswer = typeof RunAnswer.Type;

type Chosen =
	{ readonly ids: readonly string[] } | { readonly search: string; readonly filters: object };

type Failure = { readonly _tag: string };

export interface RunSource {
	readonly start: (
		resource: AnyResource,
		action: AnyAction,
		run: { readonly id: string; readonly chosen: Chosen; readonly input: object }
	) => Effect.Effect<void, Failure>;
	readonly answer: (id: string) => Effect.Effect<RunAnswer, Failure>;
	readonly cancel: (id: string) => Effect.Effect<void, Failure>;
}

export class PanelSource extends Context.Service<PanelSource, { readonly runs?: RunSource }>()(
	'Panel/Source'
) {}
