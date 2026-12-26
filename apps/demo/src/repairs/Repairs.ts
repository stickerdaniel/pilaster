import * as Schema from 'effect/Schema';
import { refersTo } from '#repo/core';
import { MayOpenRooms } from '../acting.ts';
import { Room } from '../directory.ts';
import { Records } from '../records.ts';

const Repair = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
	roomId: Schema.String.pipe(refersTo(() => Room)),
	description: Schema.String.check(Schema.isMaxLength(1000)).annotate({
		admin: { kind: 'longText' }
	}),
	cost: Schema.NullOr(
		Schema.Int.check(
			Schema.isBetween(
				{ minimum: 0, maximum: 100_000 },
				{ message: 'Enter a whole number from 0 to 100,000.' }
			)
		)
	).annotate({ title: 'Cost in coins', admin: { help: 'Leave empty until there is an offer.' } }),
	due: Schema.NullOr(Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\d$/))).annotate({
		title: 'Due on',
		admin: { kind: 'date' }
	}),
	internal: Schema.Boolean.annotate({ admin: { help: 'Only the office sees an internal repair.' } })
});

export class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right: MayOpenRooms,
	sees: ({ role }) => (role === 'office' ? {} : { internal: false })
}) {}

export class Repairs extends Records.Resource('Repairs', {
	from: RepairRecord,
	right: MayOpenRooms,
	title: 'title',
	search: ['title', 'roomId'],
	filters: ['internal'],
	sorts: ['due', 'title', 'cost'],
	list: ['title', 'roomId', 'due', 'cost', 'internal'],
	detail: ['title', 'roomId', 'due', 'cost', 'internal', 'description', 'id']
}) {}
