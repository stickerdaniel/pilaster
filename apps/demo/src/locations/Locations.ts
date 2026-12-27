import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Markup } from '#repo/core';
import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const Location = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
	floor: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100))),
	oldText: Markup()
		.check(Schema.isMaxLength(20_000))
		.annotate({
			title: 'Text of the old website',
			admin: { help: 'It is stored as HTML. The page shows it as formatted text.' }
		})
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')))
});

export class LocationRecord extends Records.Aggregate('Location', {
	schema: Location,
	right: MayOpenRooms,
	access: { oldText: { readOnly: ({ person }) => person.role !== 'office' } }
}) {}

export class Locations extends Records.Resource('Locations', {
	from: LocationRecord,
	right: MayOpenRooms,
	title: 'name',
	search: ['name'],
	sorts: ['name', 'floor'],
	list: ['name', 'floor'],
	detail: ['name', 'floor', 'oldText', 'id']
}) {}
