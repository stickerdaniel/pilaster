import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import { present } from './ast.ts';
import type { TextsOf } from './languages.ts';
import type { RecordSchema } from './record.ts';
import { nounOf, type Noun } from './words.ts';

export interface PartsSetup {
	readonly part: RecordSchema;
	readonly checked: RecordSchema;
	readonly title: string;
	readonly noun: Noun | undefined;
	readonly most: number;
}

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly parts?: PartsSetup | undefined;
		}
	}
}

export interface ListOfParts<P extends RecordSchema> extends Schema.withDecodingDefaultKey<
	Schema.$Array<P>
> {
	readonly Rebuild: ListOfParts<P>;
	readonly '~admin/ListOfParts': P;
}

export type PartHeldIn<Field> = Field extends { readonly '~admin/ListOfParts': infer P }
	? P
	: never;

export interface Part {
	readonly id: string;
	readonly [field: string]: unknown;
}

type ChangedPart<P extends RecordSchema> = {
	readonly [F in Exclude<keyof P['Type'] & keyof P['fields'], 'id'>]?: [
		TextsOf<P['fields'][F]>
	] extends [never]
		? P['Type'][F]
		: Partial<P['Type'][F]>;
};

export interface PartsChange<P = Part, Changed = Readonly<Record<string, unknown>>> {
	readonly added: readonly P[];
	readonly changed: Readonly<Record<string, Changed>>;
	readonly removed: readonly string[];
	readonly order: readonly string[];
	readonly moved: boolean;
}

export interface ChangeOfParts<P extends RecordSchema> extends Schema.Codec<
	PartsChange<P['Type'], ChangedPart<P>>
> {
	readonly '~admin/ChangeOfParts': P;
}

export const MOST_PARTS = 200;

export const partsIn = (schema: Schema.Constraint | undefined) =>
	schema && present(schema.ast).annotations?.parts;

export const fieldsOfPart = ({ part: { fields } }: PartsSetup): Schema.Struct.Fields =>
	Object.fromEntries(Object.entries(fields).filter(([field]) => field !== 'id'));

export const nounOfParts = (field: string, { noun }: PartsSetup): Noun => noun ?? nounOf(field);

export const partsOf = (value: unknown): readonly Part[] =>
	Array.isArray(value) ? (value as readonly Part[]) : [];

export const isPartsChange = (value: unknown): value is PartsChange =>
	typeof value === 'object' && value !== null && 'moved' in value;

const isPartId = (id: string) => id !== '' && !(id in Object.prototype);

const hasEachOnce = (ids: readonly string[]) => new Set(ids).size === ids.length;

const idsOf = (parts: readonly Part[]) => parts.map(({ id }) => id);

export const eachPartOnce = Schema.makeFilter<ReadonlyArray<{ readonly id: string }>>(
	(parts) => parts.every(({ id }) => isPartId(id)) && hasEachOnce(parts.map(({ id }) => id)),
	{ message: 'Give each part an id of its own, which is not empty and no name of JavaScript.' }
);

export const atMostParts = (most: number) =>
	Schema.isMaxLength(most, {
		message: `This list holds at most ${most} ${most === 1 ? 'entry' : 'entries'}.`,
		whenEntered: true
	});

const Ids = Schema.Array(Schema.String).check(
	Schema.isMaxLength(MOST_PARTS),
	Schema.isUnique({ message: 'Name each part only once.' })
);

const PartId = Schema.String.check(Schema.makeFilter(isPartId));
const NoPartId = Schema.String.check(Schema.makeFilter((id: string) => !isPartId(id)));

export const changeOfParts = (list: Schema.Constraint, changed: Schema.Struct.Fields) => {
	const { part, most } = partsIn(list) as PartsSetup;
	const parts = Schema.Array(part as unknown as Schema.Codec<Part>);
	const other = Schema.String.check(
		Schema.makeFilter((name: string) => !Object.hasOwn(changed, name))
	);
	const fields = Schema.StructWithRest(Schema.Struct(changed), [
		Schema.Record(other, Schema.Never)
	]);
	return Schema.Struct({
		added: parts.check(eachPartOnce, atMostParts(most)),
		changed: Schema.StructWithRest(Schema.Struct({}), [
			Schema.Record(PartId, fields),
			Schema.Record(NoPartId, Schema.Never)
		]).check(Schema.isMaxProperties(MOST_PARTS)),
		removed: Ids,
		order: Ids,
		moved: Schema.Boolean
	}).annotate({ changedList: list });
};

type Values = Readonly<Record<string, unknown>>;

const isTexts = (value: unknown): value is Values =>
	typeof value === 'object' &&
	value !== null &&
	!Array.isArray(value) &&
	Object.values(value).every((text) => typeof text === 'string');

const changedIn = (before: Values, after: Values): Values =>
	Object.fromEntries(
		Object.entries(after).flatMap(([field, value]) => {
			const former = before[field];
			if (Equal.equals(former, value)) return [];
			return [[field, isTexts(former) && isTexts(value) ? changedIn(former, value) : value]];
		})
	);

export const byId = (parts: readonly Part[]): ReadonlyMap<string, Part> =>
	new Map(parts.map((part) => [part.id, part]));

export const isMoved = (before: readonly Part[], after: readonly Part[]) => {
	const [held, kept] = [byId(before), byId(after)];
	const former = before.filter(({ id }) => kept.has(id));
	return after.filter(({ id }) => held.has(id)).some(({ id }, index) => id !== former[index]?.id);
};

export const partsChange = <P extends { readonly id: string }>(
	before: readonly P[],
	after: readonly P[]
): PartsChange<P, Partial<Omit<P, 'id'>>> => {
	const [seen, wanted] = [partsOf(before), partsOf(after)];
	const [held, kept] = [byId(seen), byId(wanted)];
	return {
		added: after.filter(({ id }) => !held.has(id)),
		changed: Object.fromEntries(
			wanted.flatMap((part) => {
				const changed = changedIn(held.get(part.id) ?? part, part);
				return Object.keys(changed).length > 0 ? [[part.id, changed]] : [];
			})
		) as Readonly<Record<string, Partial<Omit<P, 'id'>>>>,
		removed: idsOf(seen).filter((id) => !kept.has(id)),
		order: idsOf(wanted),
		moved: isMoved(seen, wanted)
	};
};

export const joined = (leading: readonly string[], other: readonly string[]) => {
	const order = [...leading];
	other.forEach((id, index) => {
		if (order.includes(id)) return;
		const before = other.slice(0, index).findLast((each) => order.includes(each));
		order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
	});
	return order;
};

export const mergedParts = (
	stored: readonly Part[],
	{ added, changed, removed, order, moved }: PartsChange,
	merge: (held: Part, changed: Values) => Values
): readonly Part[] => {
	const parts = new Map(byId(stored));
	for (const [id, fields] of Object.entries(changed)) {
		const held = parts.get(id);
		if (held) parts.set(id, { ...held, ...merge(held, fields), id });
	}
	for (const id of removed) parts.delete(id);
	for (const part of added) parts.set(part.id, part);
	const leading = moved ? joined(order, idsOf(stored)) : joined(idsOf(stored), order);
	return [...new Set([...leading, ...idsOf(added)])].flatMap((id) => parts.get(id) ?? []);
};
