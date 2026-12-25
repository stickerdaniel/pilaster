import * as Schema from 'effect/Schema';
import { UiSchema, type Query } from 'effect/ui';
import { Html } from 'effect/ui/html';
import type { Kit } from './kit.ts';

export type FoundResult = Query.Result<Kit['queries']['ReadRecord']>;
export type AvailableResult = Query.Result<Kit['queries']['ReadAvailable']>;

export const FoundResult = Schema.Unknown as unknown as Schema.Codec<FoundResult, unknown>;
export const AvailableResult = Schema.Unknown as unknown as Schema.Codec<AvailableResult, unknown>;

const CurrentReads = UiSchema.TaggedEnum({
	ReadRecord: { result: FoundResult },
	ReadAvailable: { result: AvailableResult }
});

export const currentOf = ({ resource: { resourceName }, queries }: Kit) =>
	Html.component({
		name: `${resourceName}Current`,
		props: Schema.Struct({ id: Schema.NullOr(Schema.String), alone: Schema.Boolean }),
		model: Schema.Null,
		message: CurrentReads,
		events: CurrentReads,
		queries: {
			record: {
				query: queries.ReadRecord,
				args: ({ props: { id } }) => (id === null ? undefined : { id }),
				dropPrevious: true,
				onChange: (result) => CurrentReads.ReadRecord({ result })
			},
			available: {
				query: queries.ReadAvailable,
				args: ({ props: { alone } }) => (alone ? {} : undefined),
				onChange: (result) => CurrentReads.ReadAvailable({ result })
			}
		}
	}).make({
		init: () => null,
		update: {
			ReadRecord: ($, read) => $.emit(read),
			ReadAvailable: ($, read) => $.emit(read)
		},
		view: (h) => h.el('template')
	});
