import * as Equal from 'effect/Equal';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { itemsOf, present } from './ast.ts';
import { readIssues, type Unfit } from './check.ts';
import { holdsEntries, pairsOf } from './entries.ts';
import { holdsReferences } from './field.ts';
import { textsOf, valuesIn } from './languages.ts';
import { pathOf, pathOfPart } from './paths.ts';
import { byId, partsIn, partsOf } from './part-list.ts';
import { idsIn } from './reference-list.ts';

type Values = Readonly<Record<string, unknown>>;

const NO_FIT = 'This value does not fit the field.';

const refusalsOf = (schema: Schema.Constraint, value: unknown): readonly string[] => {
	const read = Schema.decodeUnknownResult(Schema.toType(schema) as Schema.Codec<unknown>)(value, {
		errors: 'all'
	});
	if (Result.isSuccess(read)) return [];
	const messages = readIssues(read.failure.issue).issues.map(({ message }) => message || NO_FIT);
	return [...new Set(messages)];
};

export const isRefused = (schema: Schema.Constraint | undefined, value: unknown) =>
	schema !== undefined && refusalsOf(schema, value).length > 0;

const at = (path: string, refusals: readonly string[]): readonly Unfit[] =>
	refusals.map((text) => ({ at: [path], text, reads: [path] }));

const ofWholeList = ({ ast }: Schema.Constraint, value: unknown, stored: unknown) => {
	const checks = [...new Set([ast, present(ast)])].flatMap(({ checks = [] }) => checks);
	const [check, ...others] = checks;
	if (!check) return [];
	const list = Schema.Unknown.check(check, ...others);
	const before = Array.isArray(stored) ? refusalsOf(list, stored) : [];
	return refusalsOf(list, value).filter((text) => !before.includes(text));
};

const ofItems = (field: string, schema: Schema.Constraint, value: unknown, stored: unknown) => {
	const [item] = itemsOf(schema.ast);
	const refused = (each: unknown) => (item ? refusalsOf(Schema.make(item), each) : []);
	if (holdsEntries(schema)) {
		const held = pairsOf(stored);
		return pairsOf(value)
			.filter((pair) => !held.some((other) => Equal.equals(other, pair)))
			.flatMap((pair) => at(pathOfPart(field, pair.key), refused(pair)));
	}
	const held = idsIn(stored);
	return idsIn(value)
		.filter((id) => !held.includes(id))
		.flatMap((id) => at(field, refused(id)));
};

const misfitsAt = (
	field: string,
	schema: Schema.Constraint,
	value: unknown,
	stored: unknown
): readonly Unfit[] => {
	if (Equal.equals(value, stored)) return [];
	if (value === null) return at(field, refusalsOf(schema, value));
	const setup = partsIn(schema);
	if (setup || holdsEntries(schema) || holdsReferences(schema)) {
		const items = setup
			? misfitsOfParts(field, setup.part.fields, value, stored)
			: ofItems(field, schema, value, stored);
		return [...items, ...at(field, ofWholeList(schema, value, stored))];
	}
	const texts = textsOf(schema);
	if (texts.length === 0) return at(field, refusalsOf(schema, value));
	const [now, before] = [valuesIn(value), valuesIn(stored)];
	return texts.flatMap(({ code, schema }) =>
		now[code] === undefined || now[code] === before[code]
			? []
			: at(pathOf(field, code), refusalsOf(schema, now[code]))
	);
};

const misfitsOfParts = (
	list: string,
	fields: Schema.Struct.Fields,
	value: unknown,
	stored: unknown
) => {
	const held = byId(partsOf(stored));
	return partsOf(value).flatMap((part) => {
		const within = (path: string) => pathOf(pathOfPart(list, part.id), path);
		return misfitsIn(fields, part, held.get(part.id)).map(({ at, text, reads }) => ({
			at: at.map(within),
			text,
			reads: reads.map(within)
		}));
	});
};

export const misfitsIn = (
	fields: Schema.Struct.Fields,
	record: Values,
	stored: Values | null | undefined
): readonly Unfit[] =>
	Object.entries(fields).flatMap(([field, schema]) =>
		misfitsAt(field, schema, record[field], stored?.[field])
	);
