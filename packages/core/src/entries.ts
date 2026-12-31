import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { present } from './ast.ts';
import { CHECKED } from './checked.ts';
import { refuse } from './declare.ts';
import { joined } from './part-list.ts';

export interface Pair {
	readonly key: string;
	readonly value: string;
}
type Pairs = readonly Pair[];

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly holdsEntries?: true | undefined;
		}
	}
}

export interface ListOfEntries extends Schema.withDecodingDefaultKey<
	Schema.$Array<Schema.Struct<{ readonly key: Schema.String; readonly value: Schema.String }>>
> {
	readonly Rebuild: ListOfEntries;
	readonly '~admin/ListOfEntries': true;
}

export interface EntriesChange {
	readonly set: Pairs;
	readonly removed: readonly string[];
	readonly order: readonly string[];
}
export interface ChangeOfEntries extends Schema.Codec<EntriesChange> {
	readonly '~admin/ChangeOfEntries': true;
}

const MOST_ENTRIES = 200;

const textOf = (part: 'key' | 'value') =>
	Schema.String.check(
		Schema.isTrimmed({ message: `Enter a ${part} without spaces at its beginning and its end.` }),
		Schema.isNonEmpty({ message: `Enter a ${part}.` })
	);

const Entry = Schema.Struct({ key: textOf('key'), value: textOf('value') });

const eachKeyOnce = Schema.makeFilter<Pairs>(
	(pairs) => new Set(pairs.map(({ key }) => key)).size === pairs.length,
	{ message: 'Enter each key only once.' }
);

export const Entries = ({ most }: { readonly most: number }): ListOfEntries => {
	if (CHECKED && (!Number.isInteger(most) || most < 1 || most > MOST_ENTRIES))
		refuse(`A field holds 1 to ${MOST_ENTRIES} entries, and most: ${most} is none of them`);
	return Schema.Array(Entry)
		.annotate({ admin: { kind: 'entries' }, holdsEntries: true })
		.check(
			eachKeyOnce,
			Schema.isMaxLength(most, {
				message: `This list holds at most ${most} ${most === 1 ? 'entry' : 'entries'}.`,
				whenEntered: true
			})
		)
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))) as unknown as ListOfEntries;
};

export const holdsEntries = (schema: Schema.Constraint | undefined) =>
	schema !== undefined && present(schema.ast).annotations?.holdsEntries === true;

export const pairsOf = (value: unknown): Pairs => (Array.isArray(value) ? (value as Pairs) : []);

const Keys = Schema.Array(Schema.String).check(Schema.isMaxLength(MOST_ENTRIES));

export const changeOfEntries = (list: Schema.Constraint) =>
	Schema.Struct({
		set: Schema.Array(Entry).check(eachKeyOnce, Schema.isMaxLength(MOST_ENTRIES)),
		removed: Keys,
		order: Keys
	}).annotate({ changedList: list });

export const isEntriesChange = (value: unknown): value is EntriesChange =>
	typeof value === 'object' && value !== null && 'set' in value && 'order' in value;

export const byKey = (pairs: Pairs): ReadonlyMap<string, string> =>
	new Map(pairs.map(({ key, value }) => [key, value]));

export const entriesChange = (before: Pairs, after: Pairs): EntriesChange => {
	const [held, kept] = [byKey(before), byKey(after)];
	return {
		set: after.filter(({ key, value }) => held.get(key) !== value),
		removed: [...held.keys()].filter((key) => !kept.has(key)),
		order: [...kept.keys()]
	};
};

export const mergedEntries = (stored: Pairs, { set, removed, order }: EntriesChange): Pairs => {
	const pairs = new Map([...byKey(stored), ...byKey(set)]);
	for (const key of removed) pairs.delete(key);
	const keys = [...joined([...byKey(stored).keys()], order), ...byKey(set).keys()];
	return [...new Set(keys)].flatMap((key) => {
		const value = pairs.get(key);
		return value === undefined ? [] : [{ key, value }];
	});
};
