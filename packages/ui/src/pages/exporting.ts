import * as Schema from 'effect/Schema';
import type { AnyResource, Listing } from '#repo/core/internal';

export const MOST_EXPORTED = 100_000;

const Asked = Schema.Struct({
	columns: Schema.Array(Schema.String),
	listing: Schema.Json as unknown as Schema.Codec<Listing<AnyResource>, unknown>,
	total: Schema.NullOr(Schema.Int)
});

export const ExportAsk = Asked.fields;

export const ExportStands = Schema.TaggedUnion({
	Working: {},
	Saved: {},
	Canceled: {},
	Stopped: {
		why: Schema.Literals(['right', 'field', 'lens', 'most', 'unanswered', 'unmade']),
		field: Schema.NullOr(Schema.String)
	}
});
export type ExportStands = typeof ExportStands.Type;

export const UNMADE = ExportStands.cases.Stopped.make({ why: 'unmade', field: null });

export const Exporting = Schema.Struct({
	...ExportAsk,
	turn: Schema.Int,
	resource: Schema.String,
	done: Schema.Int,
	stands: ExportStands
});
export type Exporting = typeof Exporting.Type;

const closedMost = `An export has at most ${MOST_EXPORTED.toLocaleString('en')} rows. Narrow the list with a search or a filter.`;

export const exportClosed = (isRunning: boolean, total: number | undefined) =>
	isRunning
		? 'Another export is running. Wait for its end, or cancel it.'
		: (total ?? 0) > MOST_EXPORTED
			? closedMost
			: undefined;

type Working = Exporting & { readonly stands: { readonly _tag: 'Working' } };

export const isWorking = (exporting: Exporting | null): exporting is Working =>
	exporting?.stands._tag === 'Working';
