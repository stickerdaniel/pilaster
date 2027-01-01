import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Office, Records } from './records.ts';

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
	right: Office
}) {}
export class Coupons extends Records.Resource('Coupons', {
	from: CouponRecord,
	right: Office,
	title: 'code',
	search: ['code'],
	filters: ['state'],
	sorts: ['code']
}) {}
