import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { ChosenReference, type RecordSchema } from '#repo/core/internal';
import { partOf, type Recorded } from './flat.ts';

export class CursorRefused extends Domain.Rejection('CursorRefused') {}
export class RecordExists extends Domain.Rejection('RecordExists') {}
export const HOLDER = {
	id: Schema.String,
	reason: Schema.optionalKey(Schema.Literals(['archived', 'filling']))
};
export class RecordTaken extends Domain.Rejection('RecordTaken', {
	field: Schema.String,
	others: Schema.optionalKey(Schema.Array(Schema.String)),
	...HOLDER
}) {}
export class RecordIdRefused extends Domain.Rejection('RecordIdRefused', {
	reason: Schema.String
}) {}
export class RecordMissing extends Domain.Rejection('RecordMissing') {}
export class RecordArchived extends Domain.Rejection('RecordArchived', { by: Schema.String }) {}
export class RecordNotArchived extends Domain.Rejection('RecordNotArchived') {}
export class RecordOutOfSight extends Domain.Rejection('RecordOutOfSight', {
	fields: Schema.Array(Schema.String)
}) {}
export class FieldClosed extends Domain.Rejection('FieldClosed', { field: Schema.String }) {}
export class RecordUnfit extends Domain.Rejection('RecordUnfit', {
	problems: Schema.Array(
		Schema.Struct({ fields: Schema.Array(Schema.String), text: Schema.NullOr(Schema.String) })
	)
}) {}
export class FileRefused extends Domain.Rejection('FileRefused', {
	field: Schema.String,
	text: Schema.String
}) {}
export class ReferenceRefused extends Domain.Rejection('ReferenceRefused', {
	chosen: Schema.Array(ChosenReference)
}) {}
export class LinkExists extends Domain.Rejection('LinkExists', {
	chosen: Schema.Array(
		Schema.Struct({
			field: Schema.String,
			id: Schema.String,
			link: Schema.String,
			other: Schema.optionalKey(Schema.Struct({ field: Schema.String, id: Schema.String }))
		})
	)
}) {}
export class FieldUnseen extends Domain.Rejection('FieldUnseen', { field: Schema.String }) {}
export class SecretClosed extends Domain.Rejection('SecretClosed', { text: Schema.String }) {}
export class LensMissing extends Domain.Rejection('LensMissing', { lens: Schema.String }) {}
export class ListFilling extends Domain.Rejection('ListFilling') {}
export class OrderChanged extends Domain.Rejection('OrderChanged') {}
export class GapFull extends Domain.Rejection('GapFull') {}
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

export const unfitMistake = (tag: string) =>
	`${tag} may store values that the check on the whole record refuses, so it needs the rejection RecordUnfit`;
