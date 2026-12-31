import * as Schema from 'effect/Schema';
import type { Kit } from './kit.ts';
import type * as ListOrder from './list-order.ts';

let late: typeof ListOrder | undefined;

export const loadOrder = async () => {
	late ??= await import('./list-order.ts').catch(() => undefined);
};

export const orderIn = (kit: Kit) => {
	let order: ReturnType<typeof ListOrder.listOrderOf> | undefined;
	return () => (late ? (order ??= late.listOrderOf(kit)) : undefined);
};

export const KeptOrder = Schema.Unknown as unknown as Schema.Codec<
	ListOrder.Ordering | null,
	unknown
>;
export const withoutRefusal = (order: ListOrder.Ordering | null) =>
	order && { ...order, refused: '' };
export const OrderStep = Schema.Unknown as unknown as Schema.Codec<ListOrder.Step, unknown>;
