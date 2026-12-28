import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Country, Money, Url } from '#repo/core';
import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const NOTHING = Effect.succeed(null);

const Part = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	price: Schema.NullOr(Money('EUR').check(Schema.isGreaterThanOrEqualTo(0))).pipe(
		Schema.withDecodingDefaultKey(NOTHING)
	),
	madeIn: Schema.NullOr(Country()).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	shopPage: Schema.NullOr(Url()).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	internal: Schema.Boolean.annotate({ admin: { help: 'Only the office sees an internal part.' } })
});

export class PartRecord extends Records.Aggregate('Part', {
	schema: Part,
	right: MayOpenRooms,
	access: { price: { hidden: ({ person }) => person.role !== 'office' } },
	sees: ({ role }) => (role === 'office' ? {} : { internal: false })
}) {}
