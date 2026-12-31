import type { FieldOutline } from './field.ts';
import { pathOf } from './paths.ts';
import type { RecordSchema } from './record.ts';

type Values = Readonly<Record<string, unknown>>;

export interface Offer {
	readonly follows?: readonly string[];
	readonly where: (asked: { readonly record: never }) => object;
}
export type OffersIn = Readonly<Record<string, Offer>>;

const kept = new WeakMap<RecordSchema, OffersIn>();

export const keepOffers = <S extends RecordSchema>(record: S, offers: OffersIn): S => {
	kept.set(record, offers);
	return record;
};

export const offersIn = (record: RecordSchema): OffersIn => kept.get(record) ?? {};

export const conditionOf = ({ follows = [], where }: Offer, values: Values) => {
	if (follows.some((field) => values[field] === undefined)) return undefined;
	const { id = '' } = values;
	const record = Object.fromEntries(follows.map((field) => [field, values[field]]));
	return where({ record: { ...record, id } as never });
};

const isPlain = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);

export const equalsIn = (where: object): Values => {
	const { AND = [], ...fields } = where as { readonly AND?: readonly object[] };
	return Object.assign(
		Object.fromEntries(Object.entries(fields).filter(([, value]) => isPlain(value))),
		...AND.map(equalsIn)
	);
};

interface Held extends Pick<FieldOutline, 'id' | 'follows' | 'offered'> {
	readonly parts?: { readonly fields: readonly Held[] } | undefined;
}

const offeredAt = <F extends Held>(offers: OffersIn, path: string, field: F): F => {
	const offer = offers[path];
	const { parts } = field;
	return {
		...field,
		...(offer && { offered: true, follows: offer.follows ?? [] }),
		...(parts && {
			parts: {
				...parts,
				fields: parts.fields.map((inner) => offeredAt(offers, pathOf(path, inner.id), inner))
			}
		})
	};
};

export const withOffers = <F extends Held>(record: RecordSchema, field: F): F => {
	const offers = offersIn(record);
	return Object.keys(offers).length === 0 ? field : offeredAt(offers, field.id, field);
};
