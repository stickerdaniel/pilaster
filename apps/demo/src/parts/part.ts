import * as Schema from 'effect/Schema';
import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const Part = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	internal: Schema.Boolean.annotate({ admin: { help: 'Only the office sees an internal part.' } })
});

export class PartRecord extends Records.Aggregate('Part', {
	schema: Part,
	right: MayOpenRooms,
	sees: ({ role }) => (role === 'office' ? {} : { internal: false })
}) {}
