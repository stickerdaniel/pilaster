import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import { mergedInto } from '#repo/core/internal';
import { initialsOf, unsetIn } from './flat.ts';
import { FieldClosed } from './refusals.ts';
import { closedAmong, withheldFrom, type AnyRecord, type AnySighted } from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

export interface Turned {
	readonly opened: readonly string[];
	readonly left: readonly string[];
}

const NOTHING: Turned = { opened: [], left: [] };

export const guardOf = (sighted: AnySighted) => {
	const { schema } = sighted;
	const check = (
		fields: readonly string[],
		person: unknown,
		valuesFor: (field: string) => object
	) => {
		const field = closedAmong(sighted, fields, person, valuesFor);
		return field === undefined ? Effect.void : new FieldClosed({ field });
	};
	const creates = (person: unknown, sent: Values, set?: readonly string[]) => {
		const untouched = initialsOf(schema);
		const unset = unsetIn(schema);
		const given = { ...untouched, ...sent };
		return check(
			set ?? Object.keys(sent).filter((field) => !Equal.equals(sent[field], untouched[field])),
			person,
			(field) => ({ ...given, [field]: unset[field] })
		);
	};
	const changes = (
		person: unknown,
		stored: AnyRecord,
		sent: Values,
		set?: readonly string[],
		{ opened, left }: Turned = NOTHING
	) => {
		const withheld = withheldFrom(sighted, person, stored);
		const fields =
			set ??
			Object.keys(sent).filter(
				(field) => !Equal.equals(sent[field], stored[field]) || withheld.includes(field)
			);
		return Effect.andThen(
			check(
				fields.filter((field) => !opened.includes(field)),
				person,
				() => stored
			),
			check(
				fields.filter((field) => !left.includes(field)),
				person,
				(field) => ({ ...stored, ...sent, [field]: stored[field] })
			)
		);
	};
	return {
		opens: (person: unknown, sent: Values, field: string) =>
			closedAmong(sighted, [field], person, () => ({
				...sent,
				[field]: unsetIn(schema)[field]
			})) === undefined,
		creates,
		changes,
		sets: (person: unknown, stored: AnyRecord | null, asked: Values, turned?: Turned) => {
			const given = Object.entries(asked).filter(([, value]) => value !== undefined);
			const sent = mergedInto(
				schema.fields,
				stored ?? initialsOf(schema),
				Struct.omit(Object.fromEntries(given), ['id'])
			);
			return stored ? changes(person, stored, sent, undefined, turned) : creates(person, sent);
		}
	};
};
