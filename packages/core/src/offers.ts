import * as Equal from 'effect/Equal';
import type { FieldOutline } from './field.ts';
import { byId, partsOf, type PartsChange } from './part-list.ts';
import { pathOf } from './paths.ts';
import type { RecordSchema } from './record.ts';

type Values = Readonly<Record<string, unknown>>;

type Asked = { readonly record: never };

export interface OfferedOther {
	readonly of?: () => { readonly schema: RecordSchema };
	readonly through: string;
	readonly where?: (asked: Asked) => object;
}

export interface Offer {
	readonly follows?: readonly string[];
	readonly has?: { readonly [name in string]: OfferedOther };
	readonly where: (asked: Asked) => object;
}
export type OffersIn = Readonly<Record<string, Offer>>;

const kept = new WeakMap<RecordSchema, OffersIn>();

export const keepOffers = <S extends RecordSchema>(record: S, offers: OffersIn): S => {
	kept.set(record, offers);
	return record;
};

export const offersIn = (record: RecordSchema): OffersIn => kept.get(record) ?? {};

export const RECORD_OF_PART = 'record.id';

export const conditionOf = (
	{ follows = [], where }: Pick<Offer, 'follows' | 'where'>,
	values: Values
) => {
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

const heldBeside = (offers: OffersIn, at: string, typed: Values, stored: Values): Values =>
	Object.fromEntries(
		Object.entries(offers).flatMap(([path, { follows = [] }]) => {
			const field = path.slice(at.length);
			if (!path.startsWith(at) || field.includes('.') || field in typed) return [];
			const hasMoved = follows.some((id) => id in typed && !Equal.equals(typed[id], stored[id]));
			return hasMoved && stored[field] ? [[field, stored[field]]] : [];
		})
	);

const together = new WeakMap<RecordSchema, ReadonlyArray<readonly string[]>>();

export const keepTogether = <S extends RecordSchema>(
	record: S,
	groups: ReadonlyArray<readonly string[]>
): S => {
	together.set(record, groups);
	return record;
};

export const besideIn = (record: RecordSchema, moved: readonly string[]) =>
	(together.get(record) ?? [])
		.filter((fields) => fields.some((field) => moved.includes(field)))
		.flat();

export const withHeld = (record: RecordSchema, typed: Values, stored: Values): Values => {
	const moved = Object.keys(typed).filter((id) => !Equal.equals(typed[id], stored[id]));
	return {
		...Object.fromEntries(
			besideIn(record, moved).flatMap((field) =>
				stored[field] === undefined ? [] : [[field, stored[field]]]
			)
		),
		...typed,
		...heldBeside(offersIn(record), '', typed, stored)
	};
};

export const withHeldInParts = (
	record: RecordSchema,
	list: string,
	change: PartsChange,
	before: unknown
): PartsChange => {
	const parts = byId(partsOf(before));
	return {
		...change,
		changed: Object.fromEntries(
			Object.entries(change.changed).map(([id, typed]) => [
				id,
				{ ...typed, ...heldBeside(offersIn(record), `${list}.`, typed, parts.get(id) ?? {}) }
			])
		)
	};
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
