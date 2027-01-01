import * as Effect from 'effect/Effect';
import { openShop } from '../src/testing/shop.ts';
import { launch } from './launch.ts';

export interface Sale {
	readonly price: number;
	readonly daysAgo: number;
}

const sold = JSON.parse(localStorage.getItem('sold') ?? '[]') as readonly Sale[];

const filled = openShop.pipe(
	Effect.tap(({ client }) =>
		Effect.gen(function* () {
			const oak = { id: 'oak', name: 'Hollow Oak Goods', email: null };
			const { commits } = yield* client.CreateSupplier(oak);
			yield* client.SupplierDetails({ id: oak.id }, { atLeast: commits });
			yield* Effect.forEach(sold, ({ price, daysAgo }, index) => {
				const id = `p${index}`;
				const soldAt = Date.now() - daysAgo * 86_400_000;
				return Effect.andThen(
					client.CreateProduct({ id, name: id, sku: id, price, supplierId: oak.id, soldAt }),
					({ commits }) => client.ProductDetails({ id }, { atLeast: commits })
				);
			});
		})
	),
	Effect.map(({ sales }) => ({ views: sales }))
);

launch(filled, () => ({}));
