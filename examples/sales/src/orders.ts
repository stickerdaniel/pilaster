import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordArchived, RecordMissing, snapshotOf } from 'pilaster/domain';
import { CustomerRecord } from './customer.ts';
import { ProductRecord } from './product.ts';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Order = Schema.Struct({
	id: Schema.String,
	number: Schema.String.annotate({ title: 'Order' }),
	customerId: Schema.String.pipe(Admin.refersTo(() => CustomerRecord.schema)),
	productId: Schema.String.pipe(Admin.refersTo(() => ProductRecord.schema)),
	pieces: Schema.Int,
	total: Admin.Money('EUR'),
	payment: Admin.Choice({
		paid: 'Paid',
		open: 'Open',
		refunded: 'Refunded',
		failed: 'Failed'
	}).annotate({
		admin: {
			as: 'badge',
			variants: { paid: 'success', open: 'warning', refunded: 'secondary', failed: 'destructive' }
		}
	}),
	shipping: Admin.Choice({
		packing: 'Packing',
		shipped: 'Shipped',
		delivered: 'Delivered'
	}).annotate({
		admin: {
			as: 'badge',
			variants: { packing: 'warning', shipped: 'secondary', delivered: 'success' }
		}
	}),
	at: Schema.Int.annotate({ title: 'Ordered', admin: { kind: 'dateTime' } })
});

class OrderShipped extends Domain.Event('OrderShipped', snapshotOf(Order)) {}
class ShippedBefore extends Domain.Rejection('ShippedBefore') {}
class ShipOrder extends Domain.Command('ShipOrder', {
	middleware: [SignedIn],
	input: { id: Schema.String },
	events: [OrderShipped],
	rejects: [RecordMissing, RecordArchived, ShippedBefore]
}) {}

export class OrderRecord extends Records.Aggregate('Order', {
	schema: Order,
	right: SignedIn,
	commands: [ShipOrder],
	decide: {
		ShipOrder: ({ shipping }) =>
			shipping === 'packing' ? { shipping: 'shipped' as const } : new ShippedBefore()
	}
}) {}

class Ship extends Admin.Action('Ship', {
	command: ShipOrder,
	right: SignedIn,
	on: OrderRecord.schema,
	title: 'Ship order',
	when: { shipping: ['packing'], archived: [false] },
	given: { id: 'id' },
	sets: { shipping: 'shipped' },
	done: 'shipped',
	many: true,
	titleOfMany: (count) => (count === 1 ? 'Ship 1 order' : `Ship ${count} orders`),
	refusals: { ShippedBefore: { text: () => 'Somebody else shipped it already.' } }
}) {}

class ToShip extends Records.Lens('ToShip', {
	from: OrderRecord,
	title: 'To ship',
	help: 'Paid, and still in the warehouse.',
	where: () => ({ payment: 'paid', shipping: 'packing' }),
	list: ['number', 'customerId', 'productId', 'pieces', 'at'],
	sort: { by: 'at' }
}) {}

export class Orders extends Records.Resource('Orders', {
	from: OrderRecord,
	right: SignedIn,
	title: 'number',
	search: ['number'],
	filters: ['payment', 'at'],
	sorts: ['at', 'total', 'number'],
	list: ['number', 'customerId', 'productId', 'total', 'payment', 'shipping', 'at'],
	widths: {
		number: 100,
		customerId: 130,
		productId: 140,
		total: 110,
		payment: 110,
		shipping: 110,
		at: 190
	},
	onMany: ['Archive', 'Restore'],
	actions: [Ship],
	lenses: [ToShip]
}) {}
