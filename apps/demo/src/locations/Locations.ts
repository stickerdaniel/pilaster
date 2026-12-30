import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Address, Code, Email, Entries, Markup, Slug } from '#repo/core';
import { MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const Location = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
	floor: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100))),
	slug: Schema.NullOr(Slug({ from: 'name' }).check(Schema.isMaxLength(60))).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	),
	contact: Schema.NullOr(Email()).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	address: Schema.NullOr(Address())
		.annotate({ title: 'Delivery address' })
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	details: Entries({ most: 20 }),
	doorSign: Code({ language: 'json' })
		.check(Schema.isMaxLength(10_000))
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	oldText: Markup()
		.check(Schema.isMaxLength(20_000))
		.annotate({ title: 'Text of the old website' })
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')))
});

export class LocationRecord extends Records.Aggregate('Location', {
	schema: Location,
	right: MayOpenRooms,
	deletes: MayChangeRooms,
	access: {
		doorSign: { readOnly: ({ person }) => person.role !== 'office' },
		oldText: { readOnly: ({ person }) => person.role !== 'office' }
	}
}) {}

export class Locations extends Records.Resource('Locations', {
	from: LocationRecord,
	right: MayOpenRooms,
	title: 'name',
	subtitle: 'slug',
	copies: true,
	search: ['name'],
	sorts: ['name', 'floor'],
	list: ['name', 'floor', 'contact'],
	detail: ['name', 'floor', 'contact', 'address', 'oldText', 'details', 'doorSign', 'id'],
	onMany: ['Archive', 'Restore', 'Delete']
}) {}
