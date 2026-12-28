import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import type { RecordSchema } from '#repo/core/internal';
import { partOf, type Recorded } from './flat.ts';

export class RecordExists extends Domain.Rejection('RecordExists') {}
export class RecordIdRefused extends Domain.Rejection('RecordIdRefused', {
	reason: Schema.String
}) {}
export class RecordMissing extends Domain.Rejection('RecordMissing') {}
export class RecordArchived extends Domain.Rejection('RecordArchived', { by: Schema.String }) {}
export class RecordOutOfSight extends Domain.Rejection('RecordOutOfSight', {
	fields: Schema.Array(Schema.String)
}) {}
export class FieldClosed extends Domain.Rejection('FieldClosed', { field: Schema.String }) {}
export class RecordUnfit extends Domain.Rejection('RecordUnfit', {
	problems: Schema.Array(
		Schema.Struct({ fields: Schema.Array(Schema.String), text: Schema.NullOr(Schema.String) })
	)
}) {}
export class ReferenceRefused extends Domain.Rejection('ReferenceRefused', {
	chosen: Schema.Array(
		Schema.Struct({
			field: Schema.String,
			id: Schema.String,
			isRemoved: Schema.optionalKey(Schema.Boolean)
		})
	)
}) {}
export class FieldUnseen extends Domain.Rejection('FieldUnseen', { field: Schema.String }) {}
export class RecordHidden extends Domain.Rejection('RecordHidden') {}

export const Touch = Schema.Struct({
	field: Schema.String,
	by: Schema.String,
	revision: Schema.Int
});
export type Touch = typeof Touch.Type;

const Told = Schema.Struct({
	field: Schema.String,
	by: Schema.optionalKey(Schema.String),
	revision: Schema.optionalKey(Schema.Int)
});

export const changedMeanwhileOf = <S extends RecordSchema>(record: Recorded<S>) =>
	Domain.Rejection('ChangedMeanwhile', { record: partOf(record), changes: Schema.Array(Told) });
export interface ChangedMeanwhile<S extends RecordSchema> extends ReturnType<
	typeof changedMeanwhileOf<S>
> {
	readonly kind: 'Rejection';
}
