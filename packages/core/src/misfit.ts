import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import { itemsOf, present } from './ast.ts';
import { filtersIn } from './check.ts';
import { holdsEntries, pairsOf } from './entries.ts';
import { holdsReferences } from './field.ts';
import { textsOf, valuesIn } from './languages.ts';
import { pathOf, pathOfPart } from './paths.ts';
import { byId, partsIn, partsOf } from './part-list.ts';
import { idsIn } from './reference-list.ts';
import { isRefused, refusalsOf, type Unfit } from './unfit.ts';

type Values = Readonly<Record<string, unknown>>;

const at = (path: string, refusals: readonly string[]): readonly Unfit[] =>
	refusals.map((text) => ({ at: [path], text, reads: [path] }));

const refusalsOfWhole = (
	schema: Schema.Constraint,
	value: unknown,
	mayThrow = () => isRefused(schema, value)
) => {
	const { ast } = schema;
	const filters = [...new Set([ast, present(ast)])].flatMap(({ checks = [] }) => filtersIn(checks));
	const texts = new Set<string>();
	for (const filter of filters) {
		try {
			const refusals = refusalsOf(Schema.Unknown.check(filter), value);
			for (const text of refusals) texts.add(text);
			if (refusals.length > 0 && filter.aborted) break;
		} catch (failure) {
			if (!mayThrow()) throw failure;
		}
	}
	return [...texts];
};

const ofWholeList = (schema: Schema.Constraint, value: unknown, stored: unknown) => {
	const before = Array.isArray(stored) ? refusalsOfWhole(schema, stored, () => true) : [];
	return refusalsOfWhole(schema, value).filter((text) => !before.includes(text));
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
	const own = texts.flatMap(({ code, schema }) =>
		now[code] === undefined || now[code] === before[code]
			? []
			: at(pathOf(field, code), refusalsOf(schema, now[code]))
	);
	return [...own, ...at(field, refusalsOfWhole(schema, value))];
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
