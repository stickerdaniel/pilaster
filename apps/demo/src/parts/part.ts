import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Attachment, Country, Money, Parts, Picture, Url } from '#repo/core';
import { RecordArchived, RecordMissing, snapshotOf } from '#repo/source-domain';
import { ActingPerson, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const NOTHING = Effect.succeed(null);

const isPrice = Schema.isGreaterThanOrEqualTo(0);

const Size = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(40)),
	price: Schema.NullOr(Money('EUR').check(isPrice)),
	pack: Schema.Int.check(Schema.isGreaterThan(0)).annotate({ title: 'Pieces per pack' })
});

const Photo = Schema.NullOr(
	Picture({ most: '5 MB', shape: { width: 3, height: 2 }, leastWidth: 600 })
);

const View = Schema.Struct({
	id: Schema.String,
	photo: Photo,
	description: Schema.String.check(Schema.isMaxLength(100))
});

const Part = Schema.Struct({
	id: Schema.String.annotate({ admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	price: Schema.NullOr(Money('EUR').check(isPrice)).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	madeIn: Schema.NullOr(Country()).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	shopPage: Schema.NullOr(Url()).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	photo: Photo.pipe(Schema.withDecodingDefaultKey(NOTHING)),
	dataSheet: Schema.NullOr(Attachment({ accept: ['application/pdf'], most: '10 MB' })).pipe(
		Schema.withDecodingDefaultKey(NOTHING)
	),
	sizes: Parts(Size, { title: 'name' }),
	pictures: Parts(View, { title: 'photo', most: 12 }),
	internal: Schema.Boolean.annotate({ admin: { help: 'Only the office sees an internal part.' } })
});

class PartShown extends Domain.Event('PartShown', snapshotOf(Part)) {}
class PriceMissing extends Domain.Rejection('PriceMissing') {}
class AlreadyShown extends Domain.Rejection('AlreadyShown') {}

export class ShowPart extends Domain.Command('ShowPart', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String },
	events: [PartShown],
	rejects: [RecordMissing, RecordArchived, PriceMissing, AlreadyShown]
}) {}

const onlyOffice = {
	hidden: ({ person }: { readonly person: { readonly role: string } }) => person.role !== 'office'
};

export class PartRecord extends Records.Aggregate('Part', {
	schema: Part,
	right: MayOpenRooms,
	access: { price: onlyOffice, sizes: onlyOffice },
	sees: ({ role }) => (role === 'office' ? {} : { internal: false }),
	commands: [ShowPart],
	decide: {
		ShowPart: ({ internal, price }) => {
			if (!internal) return new AlreadyShown();
			return price === null ? new PriceMissing() : { internal: false };
		}
	}
}) {}
