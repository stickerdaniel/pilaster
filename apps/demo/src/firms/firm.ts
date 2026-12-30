import * as Schema from 'effect/Schema';
import { Email } from '#repo/core';
import { MayChangeRooms } from '../acting.ts';
import { Records } from '../records.ts';

const Firm = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
	city: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	contact: Schema.NullOr(Email())
});

export class FirmRecord extends Records.Aggregate('Firm', {
	schema: Firm,
	right: MayChangeRooms
}) {}
