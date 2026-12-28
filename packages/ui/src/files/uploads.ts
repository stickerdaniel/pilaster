import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import type { AnyResource } from '#repo/core/internal';
import type { Asks } from '../resource/resource-queries.ts';

export type AsksSource = Asks<AnyResource, 'Holds'>;

export const UploadState = UiSchema.TaggedEnum({
	Waiting: {},
	Sending: { sent: Schema.Number, secondsLeft: Schema.UndefinedOr(Schema.Number) },
	Failed: { sent: Schema.Number, reason: Schema.String },
	There: { key: Schema.String }
});
export type UploadState = typeof UploadState.Type;

export const Started = Schema.Struct({
	id: Schema.String,
	file: Schema.instanceOf(File),
	path: Schema.String,
	instead: Schema.String
});
export type Started = typeof Started.Type;

const Upload = Schema.Struct({ ...Started.fields, turn: Schema.Int, state: UploadState });
export type Upload = typeof Upload.Type;

export const Uploads = Schema.Record(Schema.String, Upload);
export type Uploads = typeof Uploads.Type;

export const Made = Schema.Struct({
	id: Schema.String,
	sent: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))
});
export type Made = typeof Made.Type;
