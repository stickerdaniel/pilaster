import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { openShop } from '../src/testing/shop.ts';
import '../src/app.css';

type Shop = Effect.Success<typeof openShop>;
type Client = Shop['client'];
type ExportPage = Effect.Success<ReturnType<Client['ProductExport']>>;
type Product = Parameters<Client['CreateProduct']>[0];

const FIELDS = [
	'name',
	'sku',
	'price',
	'supplierId',
	'size',
	'addedOn',
	'soldAt',
	'contact',
	'reason',
	'state'
];
const SUPPLIERS = [
	['oak', 'Hollow Oak Goods', 'hello@hollow-oak.example'],
	['reed', 'Reed and Rush', 'post@reed.example'],
	['north-1', 'North Mill', 'one@north-mill.example'],
	['north-2', 'North Mill', 'two@north-mill.example']
] as const;

const handleOn = ({ client, rank, line, gates }: Shop) => {
	const products = Effect.gen(function* () {
		const found: Array<ExportPage['rows'][number]['record']> = [];
		let after: string | null = null;
		do {
			const page: ExportPage = yield* client.ProductExport({
				search: '',
				filters: {},
				sort: { by: 'name', descending: false },
				after,
				fields: FIELDS
			});
			found.push(...page.rows.map(({ record }) => record));
			after = page.next;
		} while (after !== null);
		return found;
	});
	return {
		add: (given: readonly Product[]) =>
			Effect.runPromise(
				Effect.forEach(
					given,
					(product) =>
						Effect.andThen(client.CreateProduct(product), ({ commits }) =>
							client.ProductDetails({ id: product.id }, { atLeast: commits })
						),
					{ concurrency: 8, discard: true }
				)
			),
		products: () => Effect.runPromise(products),
		rank: (now: 'office' | 'reception') => Effect.runPromise(rank('office', now)),
		close: (gate: keyof typeof gates) => Effect.runPromise(Latch.close(gates[gate])),
		open: (gate: keyof typeof gates) => Effect.runPromise(Latch.open(gates[gate])),
		archiveSupplier: (id: string) => Effect.runPromise(client.ArchiveSupplier({ id })),
		cut: () => Effect.runPromise(Latch.close(line)),
		join: () => Effect.runPromise(Latch.open(line))
	};
};

declare global {
	interface Window {
		shop: ReturnType<typeof handleOn>;
	}
}

const app = Layer.unwrap(
	Effect.gen(function* () {
		const shop = yield* openShop;
		const { client, views } = shop;
		for (const [id, name, email] of SUPPLIERS) {
			const { commits } = yield* client.CreateSupplier({ id, name, email });
			yield* client.SupplierDetails({ id }, { atLeast: commits });
		}
		window.shop = handleOn(shop);
		return mountAdmin(views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
	})
);

Effect.runFork(Layer.launch(app));
