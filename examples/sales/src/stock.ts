import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { withToken } from './session.ts';
import { ShopApi } from './shop.ts';
import { openSession } from './sign-in.ts';

const DAY = 86_400_000;

const products = [
	['Linen notebook', 'paper', 14.5, 212, 'onSale'],
	['Desk tray', 'desk', 48, 37, 'onSale'],
	['Brass pen', 'writing', 32, 84, 'onSale'],
	['Felt pad', 'desk', 27.9, 0, 'soldOut'],
	['Desk lamp', 'desk', 119, 21, 'onSale'],
	['Paper clips', 'paper', 4.2, 940, 'onSale'],
	['Oak bookend', 'desk', 36, 58, 'onSale'],
	['Travel mug', 'kitchen', 24, 0, 'soldOut'],
	['Wall calendar', 'paper', 18, 163, 'onSale'],
	['Card holder', 'desk', 39, 12, 'draft'],
	['Stoneware cup', 'kitchen', 19, 77, 'onSale'],
	['Canvas tote', 'kitchen', 16, 121, 'onSale']
] as const;

const customers = [
	['Mira Holt', 'Berlin', 'DE'],
	['Jonas Weber', 'Aachen', 'DE'],
	['Priya Nair', 'London', 'GB'],
	['Tomás Silva', 'Lisbon', 'PT'],
	['Elin Berg', 'Oslo', 'NO'],
	['Noah Klein', 'Vienna', 'AT'],
	['Sofia Rossi', 'Milan', 'IT'],
	['Lea Martin', 'Lyon', 'FR'],
	['Owen Clarke', 'Dublin', 'IE'],
	['Hana Sato', 'Osaka', 'JP'],
	['Marek Nowak', 'Kraków', 'PL'],
	['Ines Vidal', 'Valencia', 'ES']
] as const;

const SUPPLIERS = {
	paper: 'Papier Nord',
	writing: 'Atelier Brass',
	desk: 'Studio Holz',
	kitchen: 'Kiln & Co'
};

const LAMP = `A lamp with a brass arm and a linen cable. The dimmer sits in the base and remembers the last light.

## In the box

- The lamp with a cable of 2 m
- A bulb with 8 W and warm light
- A key for the screws of the arm

## Care

Wipe the brass with a dry cloth. We keep [spare parts](https://example.com/parts) for ten years.`;

const POPULAR = [0, 0, 0, 0, 1, 1, 1, 4, 4, 4, 2, 2, 2, 8, 8, 10, 6];
export const ORDERS = 402;
const RECENT = 238;

const slug = (name: string) =>
	name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll(' ', '-');

const numbersFrom = (seed: number) => {
	let last = seed;
	return () => (last = (last * 48_271) % 2_147_483_647) / 2_147_483_647;
};

const paymentOf = (days: number, luck: number) => {
	if (luck < (days < 6 ? 0.66 : 0.88)) return 'paid';
	if (days < 6 && luck < 0.84) return 'open';
	return luck < (days < 6 ? 0.92 : 0.95) ? 'refunded' : 'failed';
};

const shippingOf = (days: number, luck: number, payment: ReturnType<typeof paymentOf>) => {
	if (payment === 'refunded') return 'delivered';
	if (payment !== 'paid' || days < 0.3 || (days < 2 && luck < 0.2)) return 'packing';
	return days < 0.7 || (days < 5 && luck < 0.42) ? 'shipped' : 'delivered';
};

const ordersBefore = (now: number) => {
	const next = numbersFrom(11);
	const pick = <A>(from: readonly A[]) => from[Math.floor(next() * from.length)] as A;
	return Array.from({ length: ORDERS }, (_, nth) => {
		const days = nth < RECENT ? next() ** 1.25 * 29 : 30.2 + next() * 29;
		const [product, , price] = products[pick(POPULAR)] ?? products[0];
		const [customer] = pick(customers);
		const pieces = 1 + Math.floor(next() * 9);
		const luck = next();
		const payment = paymentOf(days, luck);
		return {
			customerId: slug(customer),
			productId: slug(product),
			pieces,
			total: Math.round(pieces * price * 100) / 100,
			payment,
			shipping: shippingOf(days, luck, payment),
			at: Math.round(now - days * DAY)
		} as const;
	})
		.toSorted((one, other) => one.at - other.at)
		.map((order, nth) => ({ ...order, id: `${2041 + nth}`, number: `#${2041 + nth}` }));
};

const clientOf = (person: string) =>
	ShopApi.clientInProcess.pipe(Effect.provide(withToken(Effect.succeed(openSession(person)))));

export const stock = Effect.gen(function* () {
	const ada = yield* clientOf('ada');
	const grace = yield* clientOf('grace');
	const inTurns = { concurrency: 20, discard: true } as const;
	yield* Effect.forEach(
		products.map((product, nth) => ({ product, nth })),
		({ product: [name, category, price, stock, state], nth }) =>
			ada.CreateProduct({
				id: slug(name),
				name,
				sku: `${category.slice(0, 2).toUpperCase()}-${1040 + nth * 7}`,
				category,
				price,
				stock,
				state,
				supplier: SUPPLIERS[category],
				weight: 40 + nth * 65,
				description: name === 'Desk lamp' ? LAMP : `${name}, made in small numbers.`
			}),
		inTurns
	);
	yield* Effect.forEach(
		customers,
		([name, city, country]) =>
			ada.CreateCustomer({
				id: slug(name),
				name,
				email: `${slug(name).split('-')[0]}@example.com`,
				city,
				country
			}),
		inTurns
	);
	yield* ada.CreateCoupon({ id: 'winter10', code: 'WINTER10', percent: 10, state: 'active' });
	yield* ada.CreateCoupon({ id: 'studio5', code: 'STUDIO5', percent: 5, state: 'stopped' });
	const now = yield* Clock.currentTimeMillis;
	yield* Effect.forEach(ordersBefore(now), (order) => ada.CreateOrder(order), inTurns);
	const lamp = 'desk-lamp';
	yield* grace.UpdateProduct({ id: lamp, revision: 1, changes: { stock: 46 } });
	yield* ada.UpdateProduct({ id: lamp, revision: 2, changes: { price: 129 } });
	yield* ada.UpdateProduct({ id: lamp, revision: 3, changes: { price: 119 } });
	yield* grace.UpdateProduct({ id: lamp, revision: 4, changes: { stock: 21 } });
});
