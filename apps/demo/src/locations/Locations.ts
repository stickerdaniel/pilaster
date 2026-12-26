import * as Schema from 'effect/Schema';
import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const Location = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
	floor: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100)))
});

export class LocationRecord extends Records.Aggregate('Location', {
	schema: Location,
	right: MayOpenRooms
}) {}

export class Locations extends Records.Resource('Locations', {
	from: LocationRecord,
	right: MayOpenRooms,
	title: 'name',
	search: ['name'],
	sorts: ['name', 'floor'],
	list: ['name', 'floor'],
	detail: ['name', 'floor', 'id']
}) {}
