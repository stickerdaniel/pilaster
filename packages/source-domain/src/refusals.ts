import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';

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
	chosen: Schema.Array(Schema.Struct({ field: Schema.String, id: Schema.String }))
}) {}
export class FieldUnseen extends Domain.Rejection('FieldUnseen', { field: Schema.String }) {}
export class RecordHidden extends Domain.Rejection('RecordHidden') {}

export const Touch = Schema.Struct({
	field: Schema.String,
	by: Schema.String,
	revision: Schema.Int
});
export type Touch = typeof Touch.Type;

export const Told = Schema.Struct({
	field: Schema.String,
	by: Schema.optionalKey(Schema.String),
	revision: Schema.optionalKey(Schema.Int)
});
