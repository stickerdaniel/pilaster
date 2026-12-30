import * as Schema from 'effect/Schema';
import { Money, refersTo } from '#repo/core';
import { MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';
import { RepairRecord } from '../repairs/repair.ts';
import { FirmRecord } from './firm.ts';

const Quote = Schema.Struct({
	repair: Schema.String.pipe(refersTo(() => RepairRecord.schema)),
	firm: Schema.String.pipe(refersTo(() => FirmRecord.schema)),
	price: Money('EUR').check(Schema.isGreaterThan(0)),
	day: Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\d$/)).annotate({
		admin: { kind: 'date' }
	})
});

export class QuoteRecord extends Records.Link('Quote', {
	schema: Quote,
	between: ['repair', 'firm'],
	right: MayChangeRooms
}) {}

export class Quotes extends Records.Resource('Quotes', {
	from: QuoteRecord,
	right: MayOpenRooms,
	search: ['repair', 'firm'],
	sorts: ['price', 'day']
}) {}
