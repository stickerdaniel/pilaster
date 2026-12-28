import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import * as SchemaGetter from 'effect/SchemaGetter';
import { acceptsNull, hasDefault, isEmpty, itemsOf, present } from './ast.ts';
import { holdsEntries, type ListOfEntries } from './entries.ts';
import { holdsReferences, kindSetFor, relationOf } from './field.ts';
import { fileIn, type IsAttachment } from './file.ts';
import { textsOf, type TextsOf } from './languages.ts';
import { When } from './period.ts';
import type { TargetOf } from './record.ts';
import type { CountryField } from './texts.ts';

export interface Span<Bound extends number | string> {
	readonly from?: Bound;
	readonly to?: Bound;
}

export interface Contains {
	readonly contains: string;
}

type IsAnyText<Text extends string> =
	Record<never, never> extends Readonly<Record<Text, 1>> ? true : false;
type TextFilter = Contains | Span<string> | null;

type Narrowed<Value, Day = never> = Value extends number
	? When | Span<number> | Day
	: Value extends string
		? IsAnyText<Value> extends true
			? TextFilter
			: Value
		: Value;

type HoldsCountry<Field> = Field extends CountryField
	? true
	: Field extends
				| { readonly schema: infer Inner }
				| { readonly to: infer Inner }
				| { readonly members: readonly [infer Inner, Schema.Null] }
		? HoldsCountry<Inner>
		: false;

export type NarrowedField<Field, Value, Day = never> = Field extends ListOfEntries
	? TextFilter
	: HoldsCountry<Field> extends true
		? Exclude<Value, undefined>
		: IsAttachment<Field> extends true
			? TextFilter
			: [TextsOf<Field>] extends [never]
				? Narrowed<Exclude<Value, undefined>, Day>
				: TextFilter;

type ValueOf<S extends Schema.Constraint> = [TargetOf<S>] extends [never]
	? NarrowedField<S, S['Type']>
	: S['Type'] extends ReadonlyArray<infer Id>
		? Id | null
		: S['Type'];

type FilterOf<S extends Schema.Constraint> = Schema.optional<
	Schema.$Array<Schema.Codec<ValueOf<S>>>
>;

const DAY = 86_400_000;

export const midnight = (day: string) => {
	const at = Date.parse(`${day}T00:00:00Z`);
	return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day ? at : Number.NaN;
};

export const isDay = (text: string) => !Number.isNaN(midnight(text));

const spanOf = <Bound extends number | string>(bound: Schema.Codec<Bound>) =>
	Schema.Struct({ from: Schema.optionalKey(bound), to: Schema.optionalKey(bound) }).check(
		Schema.makeFilter(({ from, to }) =>
			from === undefined ? to !== undefined : to === undefined || from <= to
		)
	);

const Numbers = spanOf(Schema.Finite);
const Days = spanOf(Schema.String.check(Schema.makeFilter(isDay)));
const Text = Schema.Struct({
	contains: Schema.String.check(Schema.isPattern(/\S/))
});

const written = <Value, Encoded>(
	value: Schema.Codec<Value, Encoded>,
	read: (text: string) => Encoded,
	write: (value: Encoded) => string
) =>
	Schema.String.pipe(
		Schema.decodeTo(value, {
			decode: SchemaGetter.transform(read),
			encode: SchemaGetter.transform(write)
		})
	);

const spanWritten = <Bound extends number | string>(
	span: Schema.Codec<Span<Bound>>,
	boundIn: (text: string) => Bound
) =>
	written(
		span,
		(text): Span<Bound> => {
			const parts = text.split('..');
			const [from = '', to = ''] = parts.length === 2 ? parts : [];
			return {
				...(from !== '' && { from: boundIn(from) }),
				...(to !== '' && { to: boundIn(to) })
			};
		},
		({ from = '', to = '' }) => `${from}..${to}`
	);

const daysWritten = spanWritten(Days, (text) => text);

const sent = { number: Numbers, day: Days, time: Schema.Union([When, Numbers]), text: Text };
const FORMATS = {
	sent,
	asked: { ...sent, time: Schema.Union([When, Days]) },
	written: {
		number: spanWritten(Numbers, (text) => (text.trim() === '' ? NaN : Number(text))),
		day: daysWritten,
		time: Schema.Union([When, daysWritten]),
		text: written(
			Text,
			(contains) => ({ contains }),
			({ contains }) => contains
		)
	}
} as const;
export type Format = keyof typeof FORMATS;
type Narrowing = keyof typeof sent;

const plainIn = (ast: SchemaAST.AST): 'number' | 'text' | undefined => {
	const only = present(ast);
	if (SchemaAST.isUnion(only)) {
		const [first, ...others] = only.types.filter((type) => !isEmpty(type)).map(plainIn);
		return others.every((other) => other === first) ? first : undefined;
	}
	if (SchemaAST.isNumber(only) || (SchemaAST.isLiteral(only) && typeof only.literal === 'number'))
		return 'number';
	return SchemaAST.isString(only) || SchemaAST.isTemplateLiteral(only) ? 'text' : undefined;
};

export const narrowingOf = memoize((schema: Schema.Constraint): Narrowing | null => {
	const kind = kindSetFor(schema);
	if (relationOf(schema) || kind === 'country') return null;
	const holdsTexts =
		textsOf(schema).length > 0 || holdsEntries(schema) || fileIn(schema) !== undefined;
	const plain = holdsTexts ? 'text' : plainIn(Schema.toType(schema).ast);
	if (plain === 'number') return kind === 'dateTime' ? 'time' : plain;
	return plain && kind === 'date' ? 'day' : (plain ?? null);
});

const mayBeEmpty = (schema: Schema.Constraint) => {
	if (holdsEntries(schema)) return true;
	const texts = textsOf(schema).map(({ schema }) => schema);
	return (texts.length > 0 ? texts : [schema]).every((text) => Schema.is(Schema.toType(text))(''));
};

export const valueOf = (field: Schema.Constraint, format: Format): Schema.Constraint => {
	const [item] = holdsReferences(field) ? itemsOf(field.ast) : [];
	if (item) return Schema.NullOr(Schema.make(item));
	const narrowing = narrowingOf(field);
	if (!narrowing) return hasDefault(field) ? Schema.toType(field) : field;
	const value: Schema.Constraint = FORMATS[format][narrowing];
	return acceptsNull(field) || (narrowing === 'text' && mayBeEmpty(field))
		? Schema.NullOr(value)
		: value;
};

export const filterOf = <S extends Schema.Constraint>(field: S) =>
	Schema.optional(Schema.Array(valueOf(field, 'sent'))) as unknown as FilterOf<S>;

const startOf = (day: string, later = 0) =>
	Date.parse(new Date(midnight(day) + later).toISOString().slice(0, 19));

export const isSpan = (value: unknown): value is Span<never> =>
	typeof value === 'object' && value !== null && !('contains' in value);

export const momentsOf = ({ from, to }: Span<string>): Span<number> => ({
	...(from !== undefined && { from: startOf(from) }),
	...(to !== undefined && { to: startOf(to, DAY) - 1 })
});
