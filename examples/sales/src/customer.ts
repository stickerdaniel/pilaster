import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Customer = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	email: Admin.Email(),
	city: Schema.String,
	country: Admin.Country()
});

export class CustomerRecord extends Records.Aggregate('Customer', {
	schema: Customer,
	right: SignedIn
}) {}
