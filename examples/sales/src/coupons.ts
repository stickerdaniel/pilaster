import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Coupon = Schema.Struct({
	id: Schema.String,
	code: Schema.String.check(Schema.isNonEmpty()),
	percent: Schema.Int,
	state: Admin.Choice({ active: 'Active', stopped: 'Stopped' }).annotate({
		admin: { as: 'badge', variants: { active: 'success', stopped: 'secondary' } }
	})
});

export class CouponRecord extends Records.Aggregate('Coupon', {
	schema: Coupon,
	right: SignedIn
}) {}
export class Coupons extends Records.Resource('Coupons', {
	from: CouponRecord,
	right: SignedIn,
	title: 'code',
	search: ['code'],
	filters: ['state'],
	sorts: ['code']
}) {}
