import * as Schema from 'effect/Schema';
import { Secret, Url } from '#repo/core';
import { MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const Account = Schema.Struct({
	id: Schema.String.annotate({ admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
	username: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
	website: Schema.NullOr(Url()),
	password: Schema.NullOr(Secret(Schema.String.check(Schema.isMaxLength(200)))),
	recovery: Schema.NullOr(
		Secret(Schema.String.check(Schema.isMaxLength(200)).annotate({ title: 'Recovery code' }))
	),
	note: Schema.NullOr(Schema.String.check(Schema.isMaxLength(200)))
});

export class AccountRecord extends Records.Aggregate('Account', {
	schema: Account,
	right: MayChangeRooms,
	deletes: MayChangeRooms,
	reveals: MayChangeRooms
}) {}

export class Accounts extends Records.Resource('Accounts', {
	from: AccountRecord,
	right: MayOpenRooms,
	title: 'name',
	subtitle: 'username',
	search: ['name', 'username'],
	sorts: ['name'],
	list: ['name', 'username', 'website'],
	detail: ['username', 'website', 'password', 'recovery', 'note', 'createdAt', 'changedAt', 'id']
}) {}
