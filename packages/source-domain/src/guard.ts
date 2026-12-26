import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import { initialsOf, unsetIn } from './flat.ts';
import { FieldClosed } from './refusals.ts';
import { closedAmong, withheldFrom, type AnyRecord, type AnySighted } from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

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
	const changes = (person: unknown, stored: AnyRecord, sent: Values, set?: readonly string[]) => {
		const withheld = withheldFrom(sighted, person, stored);
		const fields =
			set ??
			Object.keys(sent).filter(
				(field) => !Equal.equals(sent[field], stored[field]) || withheld.includes(field)
			);
		return Effect.andThen(
			check(fields, person, () => stored),
			check(fields, person, (field) => ({ ...stored, ...sent, [field]: stored[field] }))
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
		sets: (person: unknown, stored: AnyRecord | null, asked: Values) => {
			const sent = Struct.omit(
				Object.fromEntries(Object.entries(asked).filter(([, value]) => value !== undefined)),
				['id']
			);
			return stored ? changes(person, stored, sent) : creates(person, sent);
		}
	};
};
