import type * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Hash from 'effect/Hash';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { SqlClient } from 'effect/sql/SqlClient';
import type { Fragment, Statement } from 'effect/sql/Statement';
import {
	fieldsOfPart,
	hasDefault,
	isList,
	LIST_PLACE,
	partsIn,
	pathsOf,
	searchedPathsOf,
	referencesIn,
	type After,
	type RecordSchema,
	refuse
} from '#repo/core/internal';
import type { DeletionRows } from './deletion-rows.ts';
import { kindOf } from './flat.ts';
import {
	ALIKE_LENGTH,
	alikeOf,
	cellOf,
	cursorIn,
	parse,
	positionOf,
	print,
	type Cell,
	type Position
} from './paging.ts';
import { deletedWith } from './past-rows.ts';
import { CursorRefused } from './refusals.ts';
import { asksOthers } from './held.ts';
import { DELETIONS_NAME, enterTable, openDeletions } from './postgres-deletions.ts';
import { orLeftOut } from './pulse-part.ts';
import { CLEARED_EVERY, openHere, type PostgresHere } from './postgres-here.ts';
import { openJournals, type Journals } from './postgres-journal.ts';
import { openNotices } from './postgres-notices.ts';
import { openRuns } from './postgres-runs.ts';
import { openKeysNote } from './postgres-secret-keys.ts';
import {
	disordered,
	filtersOn,
	ordered,
	orderedIn,
	plain,
	quoted,
	restored,
	storable,
	typeOf
} from './postgres-where.ts';
import type { NoticeRows } from './notice-rows.ts';
import type { RunRows } from './run-rows.ts';
import type { KeysNote } from './secret-service.ts';
import { bySize, searchedIn, sortKindOf, sortedIn, termsIn } from './rows-in-order.ts';
import {
	asText,
	exact,
	kindIn,
	NOTHING,
	RecordStore,
	relatedBy,
	wordsOf,
	type Amount,
	type Group,
	type Held,
	type InRow,
	type Measure,
	type Order,
	type Reading,
	type ReadingsAsked,
	type Related,
	type Selection,
	type Sought,
	type Steps,
	type Table,
	type TableShape,
	type Tallied,
	type Within,
	type Write
} from './store.ts';

class TableUnfit extends Schema.TaggedError<TableUnfit>()('TableUnfit', {
	table: Schema.String,
	missing: Schema.Array(Schema.String),
	unknown: Schema.Array(Schema.String)
}) {
	override get message() {
		return `The table ${this.table} in Postgres was made for other fields. It lacks [${this.missing.join(', ')}] and has [${this.unknown.join(', ')}] beyond the schema. Nothing was read or written. Raise the version of its resource by one, also after an update of the admin that adds or renames a column. The server then makes a new table and fills it from the events.`;
	}
}

class PartUnfit extends Schema.TaggedError<PartUnfit>()('PartUnfit', {
	table: Schema.String,
	list: Schema.String,
	field: Schema.String
}) {
	override get message() {
		return `The table ${this.table} in Postgres holds parts in ${this.list} from before the field ${this.field}. Give ${this.field} a first value with Schema.withDecodingDefaultKey, or make it Schema.NullOr. Nothing was read or written.`;
	}
}

const sortable = (value: Cell) => (typeof value === 'string' ? ordered(value) : value);
const storedAs = (value: Cell) => (typeof value === 'string' ? storable(value) : value);

type AnyRow = { readonly id: string };

interface Column {
	readonly name: string;
	readonly type: string;
	readonly valueIn: (row: AnyRow) => unknown;
}

const sortNameOf = ({ fields }: RecordSchema, by: string) => {
	const [first = by] = pathsOf(by, fields[by]);
	return `order.${first}`;
};

const searchPartsOf = ({ fields }: RecordSchema, field: string) =>
	partsIn(fields[field])
		? []
		: searchedPathsOf(field, fields[field]).map((path) => ({ path, name: `words.${path}` }));

const rowOf = ({ fields }: RecordSchema) =>
	Schema.Struct(
		Object.fromEntries(
			Object.entries(fields).map(([field, schema]) => [
				field,
				partsIn(schema) ? schema : Schema.toType(schema)
			])
		)
	) as unknown as Schema.Codec<AnyRow>;

const neededInParts = ({ fields }: RecordSchema) =>
	Object.entries(fields).flatMap(([list, schema]) => {
		const parts = partsIn(schema);
		return Object.entries(parts ? fieldsOfPart(parts) : {}).flatMap(([field, each]) =>
			hasDefault(each) ? [] : [{ list, field }]
		);
	});

const SAMPLED = 100;

const columnsOf = (record: RecordSchema): readonly Column[] => {
	const { fields } = record;
	return Object.entries(fields).flatMap(([field, schema]): readonly Column[] => {
		const kind = kindOf(schema);
		const sorted = kindIn(fields, field);
		return [
			{
				name: `value.${field}`,
				type: typeOf(kind),
				valueIn: (row) => {
					const value = plain(cellOf(row, field));
					return kind || value === null ? value : JSON.stringify(value);
				}
			},
			...searchPartsOf(record, field).map(({ path, name }) => ({
				name,
				type: 'text',
				valueIn: (row: AnyRow) => storable(searchedIn(fields, row, field)[path] ?? '')
			})),
			...(sorted
				? [
						{
							name: sortNameOf(record, field),
							type: typeOf(sorted),
							valueIn: (row: AnyRow) =>
								sortable(positionOf(sortedIn(fields, row, field), row.id).value)
						}
					]
				: [])
		];
	});
};

const EDGES =
	"U&' \\0009\\000A\\000B\\000C\\000D\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'";
const LAST = "U&'\\+10FFFF'";
const UNCOMPRESSED_BYTES = 8160;
const LONGEST_HOLD = '1s';
const LACKS_PAST = 'lacks past';

interface Index {
	readonly name: string;
	readonly columns: readonly string[];
	readonly beside: readonly string[];
}

const besideName = (name: string, beside: readonly string[]) =>
	beside.length > 0 ? `${name} beside ${beside.join(' ')}` : name;

const indexWith = (
	name: string,
	columns: readonly string[],
	beside: readonly string[] = []
): Index => ({
	name: besideName(name, beside),
	columns,
	beside: beside.map((field) => `value.${field}`)
});

const PLANNED_EACH_TIME =
	"SELECT set_config('jit', 'off', true), set_config('plan_cache_mode', 'force_custom_plan', true)";

type Alias = 'related' | 'far';

const openTable = Effect.fnUntraced(function* (
	sql: SqlClient,
	{
		name,
		schema,
		sorts,
		of,
		by: key,
		placedWithin,
		ends = ['', ''],
		asks = false,
		unique = []
	}: TableShape,
	among: (related: Related | Held, alias: Alias) => Fragment
) {
	const raw = (text: string) => sql.literal(text);
	const named = (column: string) => raw(quoted(column));
	const table = named(name);
	const [id, row, seen] = ['id', 'row', 'seen'].map(named) as [Fragment, Fragment, Fragment];
	const columns = columnsOf(schema);
	const holdsList = (field: string) => isList(schema.fields[field] ?? Schema.Never);
	const codec = Schema.fromJsonString(Schema.toCodecJson(rowOf(schema)));
	const unchecked = { disableChecks: true };
	const encode = Schema.encodeSync(codec, unchecked);
	const decode = Schema.decodeSync(codec, unchecked);
	const typeIn = (type: string) => raw(type === 'text' ? 'text COLLATE "C"' : type);

	const alikeAt = (field: string) => {
		const key = named(sortNameOf(schema, field));
		return kindIn(schema.fields, field) === 'string'
			? sql`left(btrim(replace(${key}, ${raw(LAST)}, ''), ${raw(EDGES)}), ${raw(String(ALIKE_LENGTH))})`
			: key;
	};

	const prepare = Effect.gen(function* () {
		yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${quoted(name)}, 0))`;
		if (of) yield* enterTable(sql, name, of);
		yield* sql`CREATE TABLE IF NOT EXISTS ${table} (
			${id} text COLLATE "C" PRIMARY KEY,
			${row} json,
			${seen} jsonb NOT NULL,
			${sql.csv(columns.map((column) => sql`${named(column.name)} ${typeIn(column.type)}`))}
		) WITH (toast_tuple_target = ${raw(String(UNCOMPRESSED_BYTES))})`;
		const found = yield* sql<{ readonly name: string; readonly type: string }>`
			SELECT attname AS name, format_type(atttypid, atttypmod) AS type FROM pg_attribute
			WHERE attrelid = to_regclass(${quoted(name)}) AND attnum > 0 AND NOT attisdropped`;
		const print = (column: { readonly name: string; readonly type: string }) =>
			`${column.name} ${column.type.replace('float8', 'double precision')}`;
		const wanted = ['id text', 'row json', 'seen jsonb', ...columns.map(print)];
		const held = found.map(print);
		const missing = wanted.filter((column) => !held.includes(column));
		const unknown = held.filter((column) => !wanted.includes(column));
		if (missing.length + unknown.length > 0)
			return yield* new TableUnfit({ table: name, missing, unknown });
		for (const { list, field } of neededInParts(schema)) {
			const at = named(`value.${list}`);
			const [unfit] = yield* sql`SELECT 1 FROM (
					SELECT ${at} FROM ${table} WHERE jsonb_array_length(${at}) > 0 LIMIT ${SAMPLED}
				) AS held, jsonb_array_elements(${at}) AS part(value)
				WHERE NOT part.value ? ${field}::text LIMIT 1`;
			if (unfit) return yield* new PartUnfit({ table: name, list, field });
		}
		const first = sorts.slice(0, 1);
		const archived =
			kindOf(schema.fields['archived'] ?? Schema.Never) === 'boolean' ? ['archived'] : [];
		const besideFirst = [...archived, ...(asks ? ['id'] : [])];
		const references = referencesIn(schema).filter((field) => !holdsList(field));
		const orders = [
			...sorts.map((by, place) =>
				indexWith(by, [sortNameOf(schema, by)], place === 0 ? besideFirst : [])
			),
			...references.map((field) => {
				const inside = field === placedWithin ? [LIST_PLACE] : first;
				const other = ends.includes(field) ? ends.filter((end) => end !== field) : [];
				return indexWith(
					[field, ...inside].join(' '),
					[`value.${field}`, ...inside.map((by) => sortNameOf(schema, by))],
					[...archived, ...other]
				);
			})
		];
		for (const { name: by, columns, beside } of orders)
			yield* sql`CREATE INDEX IF NOT EXISTS ${raw(indexName(name, by))}
				ON ${table} (${sql.csv([...columns.map(named), id])})
				${beside.length > 0 ? sql`INCLUDE (${sql.csv(beside.map(named))})` : sql``}
				WHERE ${row} IS NOT NULL`;
		if (key !== undefined)
			yield* sql`CREATE INDEX IF NOT EXISTS ${raw(indexName(name, `${key} exactly`))}
				ON ${table} USING hash (${named(`value.${key}`)}) WHERE ${row} IS NOT NULL`;
		for (const fields of unique)
			yield* sql`CREATE INDEX IF NOT EXISTS ${raw(indexName(name, `${fields.join(' ')} unique`))}
				ON ${table} (${sql.csv(fields.map((field) => sql`(${alikeAt(field)})`))})
				WHERE ${row} IS NOT NULL`;
		const kept = orders.map((order) => order.name);
		const besides = [[], ['id'], ...references.map((field) => [field])].flatMap((last) => [
			last,
			['archived', ...last]
		]);
		const replaced = [
			...sorts,
			...references.flatMap((field) => [
				field,
				...[LIST_PLACE, ...sorts].map((by) => `${field} ${by}`)
			])
		]
			.flatMap((by) => besides.map((beside) => besideName(by, beside)))
			.filter((by) => !kept.includes(by))
			.map((by) => wholeName(name, by));
		return yield* sql<{ readonly index: string }>`
			SELECT format('%I.%I', nspname, relname) AS index FROM pg_index
			JOIN pg_class ON pg_class.oid = indexrelid
			JOIN pg_namespace ON pg_namespace.oid = relnamespace
			WHERE indrelid = to_regclass(${quoted(name)}) AND relname = ANY(${replaced}::text[]::name[])`;
	});
	const drop = Effect.fnUntraced(function* (index: string) {
		yield* sql`SELECT set_config('lock_timeout', ${LONGEST_HOLD}, true)`;
		yield* sql`DROP INDEX IF EXISTS ${raw(index)}`;
	});
	for (const { index } of yield* sql.withTransaction(prepare))
		yield* sql
			.withTransaction(drop(index))
			.pipe(
				Effect.catchCause((cause) =>
					Effect.logWarning(`The index ${index} is of no use and stays until the next start`, cause)
				)
			);

	const { matching, every, some } = filtersOn(sql, (field) => {
		const schemaOf = schema.fields[field];
		if (!schemaOf) return { at: sql`NULL::jsonb`, kind: undefined };
		const kind = kindOf(schemaOf);
		const isIndexed = kind === 'number' && sorts.includes(field);
		return {
			at: named(`value.${field}`),
			kind,
			indexed: isIndexed ? named(sortNameOf(schema, field)) : undefined
		};
	});

	const textHolds = (name: string, term: string) =>
		sql`strpos(${named(name)}, ${storable(term)}) > 0`;

	const textBegins = (name: string, term: string) =>
		sql`starts_with(${named(name)}, ${storable(term)})`;

	const listed = (at: Fragment) =>
		sql`jsonb_array_elements_text(CASE WHEN jsonb_typeof(${at}) = 'array' THEN ${at} ELSE '[]' END)`;

	const placeFor = (alias?: Alias) => ({
		at: alias ? raw(alias) : table,
		next: alias ? ('far' as const) : ('related' as const)
	});

	const standsIn = (related: Related, held: Fragment, next: Alias, from: Fragment = sql``) =>
		sql`EXISTS (SELECT 1 FROM ${from}${named(related.table)} AS ${raw(next)}
			WHERE ${raw(next)}.${id} = ${orderedIn(sql, held)} AND ${among(related, next)})`;

	const isHeldBy = (held: Held) => {
		const { at, next } = placeFor();
		return sql`EXISTS (SELECT 1 FROM ${named(held.table)} AS ${raw(next)}
			WHERE ${raw(next)}.${named(`value.${held.through}`)} = ${at}.${named('value.id')}
				AND ${among(held, next)})`;
	};

	const holdsWord = (word: string, { fields, refers, as }: Sought, alias?: Alias) => {
		const { at: rows, next } = placeFor(alias);
		const matches = as === 'start' ? textBegins : textHolds;
		return some([
			...fields
				.flatMap((field) => searchPartsOf(schema, field))
				.map(({ name }) => matches(name, word)),
			...Object.entries(refers).map(([field, related]) => {
				const at = sql`${rows}.${named(`value.${field}`)}`;
				if (!('table' in related)) {
					const ids = sql`${related.map(storable)}::text[]`;
					return sql`COALESCE(${holdsList(field) ? sql`${at} ?| ${ids}` : sql`${at}::text = ANY(${ids})`}, FALSE)`;
				}
				const [from, held] = holdsList(field)
					? [sql`${listed(at)} AS held(word), `, sql`held.word`]
					: [sql``, sql`${at}::text`];
				return standsIn(relatedBy(related, word, as), held, next, from);
			})
		]);
	};

	const sought = (search: Sought, alias?: Alias) =>
		every(wordsOf(search).map((word) => holdsWord(word, search, alias)));

	const allWithin = (within: Within = {}, alias?: Alias) => {
		const { at, next } = placeFor(alias);
		return Object.entries(within).map(([field, related]) =>
			standsIn(related, sql`${at}.${named(`value.${field}`)}::text`, next)
		);
	};

	const chosen = (
		{ where, within, either, asked = [], search, contains, alike = {} }: Selection<AnyRow>,
		alias?: Alias
	) =>
		sql.and([
			sql`${row} IS NOT NULL`,
			...(isAmong(where.id) ? [sql`${id} = ANY(${where.id.in.map(ordered)}::text[])`] : []),
			matching(where),
			...Object.entries(alike).map(
				([field, value]) => sql`${alikeAt(field)} = ${storedAs(alikeOf(value))}`
			),
			...allWithin(within, alias),
			...asked.map(({ where, has }) =>
				matching(
					where,
					Object.fromEntries(Object.entries(has).map(([name, held]) => [name, isHeldBy(held)]))
				)
			),
			...(either
				? [
						some(
							either.map((each) => every([matching(each.where), ...allWithin(each.within, alias)]))
						)
					]
				: []),
			...(search ? [sought(search, alias)] : []),
			...termsIn({ contains }).map(({ field, terms }) => {
				const names = searchPartsOf(schema, field).map(({ name }) => name);
				return some(
					terms.map((term) => {
						if (typeof term === 'string') return some(names.map((name) => textHolds(name, term)));
						return term === null
							? every(names.map((name) => sql`${named(name)} = ''`))
							: some(names.map((name) => sql`${named(name)} <> ''`));
					})
				);
			})
		]);

	const rowsOf = (statement: Statement<{ readonly row: string }>) =>
		Effect.map(statement, (rows) => rows.map((found) => decode(found.row)));

	const walk = (
		selection: Selection<AnyRow>,
		{ by, descending }: Order,
		{
			from,
			backwards = false,
			isPast = !backwards,
			skip = 0,
			take
		}: {
			readonly from?: Position | undefined;
			readonly backwards?: boolean;
			readonly isPast?: boolean;
			readonly skip?: number;
			readonly take: number;
		}
	) => {
		const falling = descending !== backwards;
		const direction = raw(falling ? 'DESC' : 'ASC');
		const beyond = raw(`${falling ? '<' : '>'}${isPast ? '' : '='}`);
		const key = named(sortNameOf(schema, by));
		const type = raw(typeOf(sortKindOf(schema.fields, by)));
		const part = (isEmpty: boolean, bound: Fragment) =>
			sql`(SELECT ${row}, ${raw(String(isEmpty))} AS "empty", ${key} AS "key", ${id}
				FROM ${table}
				WHERE ${chosen(selection)} AND ${key} ${raw(isEmpty ? 'IS NULL' : 'IS NOT NULL')} AND ${bound}
				ORDER BY ${key} ${direction}, ${id} ${direction}
				LIMIT ${skip + take})`;
		const whole = sql`TRUE`;
		const at = from && ordered(from.id);
		const parts =
			from === undefined
				? [part(false, whole), part(true, whole)]
				: from.value === null
					? [part(true, sql`${id} ${beyond} ${at}`), ...(backwards ? [part(false, whole)] : [])]
					: [
							part(
								false,
								sql`(${key}, ${id}) ${beyond} (${sortable(from.value)}::${type}, ${at}::text)`
							),
							...(backwards ? [] : [part(true, whole)])
						];
		return rowsOf(
			sql`SELECT ${row}::text AS "row" FROM (${sql.join(' UNION ALL ', false)(parts)}) AS found
				ORDER BY "empty" ${raw(backwards ? 'DESC' : 'ASC')}, "key" ${direction}, ${id} ${direction}
				OFFSET ${skip} LIMIT ${take}`
		);
	};

	const count = (selection: Selection<AnyRow>) =>
		Effect.map(
			sql<{ readonly count: number }>`
				SELECT count(*)::int AS count FROM ${table} WHERE ${chosen(selection)}`,
			([found]) => found?.count ?? 0
		);

	const atMost = (selection: Selection<AnyRow>, most: number) =>
		sql`SELECT count(*)::int AS "count" FROM (
			SELECT 1 FROM ${table} WHERE ${chosen(selection)} LIMIT ${most}
		) AS few`;

	const find = (selection: Selection<AnyRow>, by: string, take: number, beginning?: Sought) => {
		const key = named(sortNameOf(schema, by));
		const [isFirst, isNext] = [beginning, asText(selection.search)].map((search) =>
			search ? sought(search) : sql`FALSE`
		) as [Fragment, Fragment];
		const rank = sql`CASE WHEN ${isFirst} THEN 0 WHEN ${isNext} THEN 1 ELSE 2 END`;
		return Effect.map(
			sql<{ readonly row: string; readonly count: number }>`
				SELECT kept.${row}::text AS "row", found."count" FROM (
					SELECT ${id}, count(*) OVER ()::int AS "count", ${rank} AS "rank", ${key} AS "key"
					FROM ${table} WHERE ${chosen(selection)}
					ORDER BY "rank", "key" NULLS LAST, ${id} LIMIT ${take}
				) AS found JOIN ${table} AS kept ON kept.${id} = found.${id}
				ORDER BY found."rank", found."key" NULLS LAST, found.${id}`,
			(found) => ({
				entries: found.map(({ row }) => decode(row)),
				count: found[0]?.count ?? 0
			})
		);
	};

	const amountsOf = (field: string | undefined) => {
		if (field === undefined) return sql`count(*)::int AS "count", 0 AS "held", 0 AS "sum"`;
		const at = named(`value.${field}`);
		return sql`count(*)::int AS "count", count(${at})::int AS "held",
			COALESCE(sum(${at}::numeric), 0)::float8 AS "sum"`;
	};
	const exactly = <A extends Amount>(amount: A): A => ({ ...amount, sum: exact(amount.sum) });

	const tally = (selection: Selection<AnyRow>, by: string, most: number, measure?: Measure) => {
		const size = sql.literal(
			{ count: '"count"', sum: '"sum"', average: '"sum" / NULLIF("held", 0)' }[
				measure?.as ?? 'count'
			]
		);
		return Effect.map(
			sql<Group & { readonly counts: number; readonly holds: number; readonly sums: number }>`
				SELECT *, (sum("count") OVER ())::int AS "counts", (sum("held") OVER ())::int AS "holds",
					(sum("sum"::numeric) OVER ())::float8 AS "sums"
				FROM (
					SELECT ${named(`value.${by}`)} AS "value", ${amountsOf(measure?.field)}
					FROM ${table} WHERE ${chosen(selection)} GROUP BY 1
				) AS part ORDER BY ${size} DESC NULLS LAST, "value" LIMIT ${most}`,
			(found): Tallied => {
				const [{ counts, holds, sums } = { counts: 0, holds: 0, sums: 0 }] = found;
				const parts = found.map(({ value, count, held, sum }) =>
					exactly({
						value: typeof value === 'string' ? restored(value) : value,
						count,
						held,
						sum
					})
				);
				return {
					...exactly({ count: counts, held: holds, sum: sums }),
					parts: parts.sort(bySize(measure))
				};
			}
		);
	};

	const amounts = (selection: Selection<AnyRow>, field?: string, steps?: Steps) => {
		if (!steps)
			return Effect.map(
				sql<Amount>`SELECT ${amountsOf(field)} FROM ${table} WHERE ${chosen(selection)}`,
				(found): readonly Amount[] => found.map(exactly)
			);
		const { by, starts } = steps;
		return Effect.map(
			sql<Amount & { readonly step: number }>`
				SELECT width_bucket(${named(`value.${by}`)}, ${starts}::float8[]) AS "step", ${amountsOf(field)}
				FROM ${table} WHERE ${chosen(selection)} GROUP BY 1`,
			(found) => {
				const inStep = new Map(
					found.map(({ step, ...amount }) => [step - 1, exactly(amount)] as const)
				);
				return starts.map((_, step) => inStep.get(step) ?? NOTHING);
			}
		);
	};

	const amountsInRows = (
		selection: Selection<AnyRow>,
		through: string,
		field?: string,
		steps?: Steps
	) => {
		const step = steps
			? sql`width_bucket(${named(`value.${steps.by}`)}, ${steps.starts}::float8[]) - 1`
			: sql`0`;
		return Effect.map(
			sql<InRow>`
				SELECT ${named(`value.${through}`)} AS "id", ${step} AS "step", ${amountsOf(field)}
				FROM ${table} WHERE ${chosen(selection)} GROUP BY 1, 2`,
			(found): readonly InRow[] =>
				found.map((amount) => exactly({ ...amount, id: restored(amount.id) }))
		);
	};

	const readings = (selection: Selection<AnyRow>, { of, by, among }: ReadingsAsked) => {
		const [at, amount] = [named(`value.${by}`), named(`value.${of}`)];
		const isMost = 'most' in among;
		const step = isMost ? sql`0` : sql`width_bucket(${at}, ${among.starts}::float8[])`;
		const newest = isMost ? sql`LIMIT ${among.most}` : sql``;
		return sql<Reading>`
			SELECT "at", "amount" FROM (
				SELECT ${isMost ? sql`` : sql`DISTINCT ON ("step")`} ${step} AS "step",
					${at}::float8 AS "at", ${amount}::float8 AS "amount", ${id} AS "id"
				FROM ${table} WHERE ${chosen(selection)} AND ${at} IS NOT NULL AND ${amount} IS NOT NULL
				ORDER BY "step", "at" DESC, "id" DESC ${newest}
			) AS newest ORDER BY "at", "id"`;
	};

	const words = (selection: Selection<AnyRow>, field: string) => {
		const at = named(`value.${field}`);
		return Effect.map(
			sql<{ readonly word: string }>`
				SELECT DISTINCT item.word FROM ${table}, ${listed(at)} AS item(word) WHERE ${chosen(selection)}`,
			(found) => found.map(({ word }) => restored(word))
		);
	};

	const cursorAt = ({ by }: Order, found: AnyRow | undefined) =>
		found ? print(positionOf(sortedIn(schema.fields, found, by), found.id)) : null;

	const write = ({ id: key, row: written, stream, seq, lacksPast }: Write<AnyRow>) => {
		const cells = columns.map(({ name, type, valueIn }) => ({
			column: named(name),
			value: sql`${written && valueIn(written)}::${raw(type)}`
		}));
		const source = storable(stream);
		const owner = written && deletedWith(written);
		const isTaken =
			owner && of
				? sql`NOT EXISTS (SELECT 1 FROM ${sql(DELETIONS_NAME)} AS deleted
					WHERE deleted.aggregate = ${of.aggregate} AND deleted.id = ${storable(owner)})`
				: sql`TRUE`;
		return sql`INSERT INTO ${table} AS kept (${sql.csv([id, row, seen, ...cells.map(({ column }) => column)])})
			SELECT ${sql.csv([
				sql`${ordered(key)}::text`,
				sql`${written && encode(written)}::json`,
				sql`${JSON.stringify({ [source]: seq, ...(lacksPast && { [LACKS_PAST]: true }) })}::jsonb`,
				...cells.map(({ value }) => value)
			])} WHERE ${isTaken}
			ON CONFLICT (${id}) DO UPDATE SET
				${seen} = (kept.${seen} - ${LACKS_PAST}::text) || excluded.${seen},
				${sql.csv([row, ...cells.map(({ column }) => column)].map((column) => sql`${column} = excluded.${column}`))}
			WHERE COALESCE((kept.${seen} ->> ${source}::text)::float8, 0)
				< ${seq}::float8 + (kept.${seen} ? ${LACKS_PAST}::text AND NOT excluded.${seen} ? ${LACKS_PAST}::text)::int`;
	};

	const standingOf = Effect.fnUntraced(function* (ids: readonly string[], withRow: boolean) {
		const found = yield* sql<{
			readonly id: string;
			readonly row: string | null;
			readonly seen: Readonly<Record<string, number | true>>;
		}>`SELECT ${id} AS id, ${withRow ? sql`${row}::text` : sql`NULL`} AS "row", ${seen} AS seen
			FROM ${table} WHERE ${id} = ANY (${ids.map(ordered)}::text[])`;
		return new Map(
			found.map(({ id, row, seen }) => [
				disordered(id),
				{
					row: row === null ? null : decode(row),
					lacksPast: LACKS_PAST in seen,
					seqIn: (stream: string) => Number(seen[storable(stream)] ?? 0)
				}
			])
		);
	});

	return {
		chosen,
		write: (writes: ReadonlyArray<Write<AnyRow>>) => {
			const written = Effect.forEach(writes, write, { discard: true });
			return writes.length > 1 ? sql.withTransaction(written) : written;
		},
		seen: (ids: readonly string[]) => standingOf(ids, false),
		standing: (ids: readonly string[]) => standingOf(ids, true),
		page: Effect.fnUntraced(function* (
			selection: Selection<AnyRow>,
			order: Order,
			after: After,
			take: number
		) {
			const cursor = cursorIn(after);
			const from =
				cursor === undefined ? undefined : parse(cursor, sortKindOf(schema.fields, order.by));
			if (cursor !== undefined && !from) return yield* new CursorRefused();
			const isUp = cursor !== undefined && cursor !== after;
			const found = yield* walk(selection, order, {
				from,
				backwards: isUp,
				isPast: true,
				skip: Number(cursor === undefined && after),
				take: take + 1
			});
			const isMore = found.length > take;
			const entries = found.slice(0, take);
			if (isUp) entries.reverse();
			const [first] = entries;
			const hasAbove = isUp ? isMore : after !== null && after !== 0;
			const start = first && {
				from: positionOf(sortedIn(schema.fields, first, order.by), first.id),
				skip: take + 1
			};
			const above = typeof after === 'string' ? { from, skip: take } : start;
			const [previous] =
				hasAbove && above
					? yield* walk(selection, order, { ...above, backwards: true, take: 1 })
					: [];
			return {
				entries,
				previous: cursorAt(order, previous),
				before: hasAbove ? cursorAt(order, first) : null,
				next: (isUp ? entries.length > 0 : isMore) ? cursorAt(order, entries.at(-1)) : null
			};
		}),
		lastCursor: Effect.fnUntraced(function* (
			selection: Selection<AnyRow>,
			order: Order,
			take: number
		) {
			const total = yield* count(selection);
			if (total <= take) return null;
			const onLastPage = ((total - 1) % take) + 1;
			const [before] = yield* walk(selection, order, {
				backwards: true,
				skip: onLastPage,
				take: 1
			});
			return cursorAt(order, before);
		}),
		count,
		atMost,
		find,
		tally,
		amounts,
		amountsInRows,
		readings,
		words,
		all: (selection: Selection<AnyRow>) =>
			rowsOf(
				sql`SELECT ${row}::text AS "row" FROM ${table} WHERE ${chosen(selection)} ORDER BY ${id}`
			)
	};
});

const isAmong = Schema.is(Schema.Struct({ in: Schema.Array(Schema.String) }));

const wholeName = (table: string, by: string) =>
	`${Hash.string(JSON.stringify([table, by])) >>> 0} ${table} ${by}`;

const indexName = (table: string, by: string) => `"${wholeName(table, by).replaceAll('"', '""')}"`;

const onceDone = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.cachedWithTTL(effect, (exit) => (Exit.isSuccess(exit) ? Duration.infinity : 0));

export const layerPostgres = <E, R>(
	client: Layer.Layer<SqlClient, E, R>,
	{ model }: { readonly model: Domain.Model.Any }
) =>
	Layer.effect(
		RecordStore,
		Effect.gen(function* () {
			const scope = yield* Effect.scope;
			const context = yield* Effect.context<R>();
			const connected = yield* onceDone(
				Layer.buildWithScope(client, scope).pipe(
					Effect.map((built) => Context.get(built, SqlClient).withoutTransforms()),
					Effect.provideContext(context)
				)
			);
			const rowsIn = Effect.fnUntraced(function* <Rows extends object>(
				open: Effect.Effect<unknown, unknown>
			) {
				const opened = yield* onceDone(open);
				type Ask = (...asked: readonly never[]) => Effect.Effect<unknown>;
				return new Proxy({} as Rows, {
					get:
						(_, name) =>
						(...asked: readonly never[]) =>
							Effect.orDie(
								Effect.flatMap(opened, (rows) =>
									(rows as Readonly<Record<PropertyKey, Ask>>)[name]!(...asked)
								)
							)
				});
			});
			const withDeletions = yield* onceDone(
				Effect.flatMap(connected, (sql) =>
					Effect.map(openDeletions(sql), (deletions) => ({ sql, deletions }))
				)
			);
			type Opened = Effect.Success<ReturnType<typeof openTable>>;
			const openings = new Map<string, Effect.Effect<Opened, unknown>>();
			const ready = new Map<string, Opened>();
			const openingOf = (name: string) =>
				openings.get(name) ?? Effect.die(new Error(`The table ${name} was never opened`));
			const among = (asked: Related | Held, alias: Alias) => {
				const { table, where } = asked;
				const related = ready.get(table) ?? refuse(`The table ${table} was not opened in time`);
				if ('through' in asked) return related.chosen({ where, within: asked.within ?? {} }, alias);
				const { search } = asked;
				return related.chosen(
					{ where, ...(search && { search: { ...search, refers: {} } }) },
					alias
				);
			};
			const openFor = (
				{ within, either = [], asked = [], search }: Partial<Selection<AnyRow>>,
				beginning?: Sought
			) =>
				Effect.forEach(
					[
						within,
						...either.map((each) => each.within),
						...asked.flatMap(({ has }) => [has, ...Object.values(has).map((held) => held.within)]),
						search?.refers,
						beginning?.refers
					].flatMap((each) => Object.values<Related | Held | readonly string[]>(each ?? {})),
					(each) => ('table' in each ? openingOf(each.table) : Effect.void),
					{ discard: true }
				);
			const plannedWell = <A, E, R>(
				ask: Effect.Effect<A, E, R>,
				...selections: ReadonlyArray<Partial<Selection<AnyRow>>>
			) =>
				selections.some(asksOthers)
					? Effect.flatMap(withDeletions, ({ sql }) =>
							sql.withTransaction(Effect.andThen(sql.unsafe(PLANNED_EACH_TIME), ask))
						)
					: ask;
			const here = yield* rowsIn<PostgresHere>(
				Effect.flatMap(connected, (sql) => openHere(sql, scope))
			);
			yield* Effect.forkIn(Effect.delay(Effect.ignoreCause(here.clear()), CLEARED_EVERY), scope);
			return {
				runs: yield* rowsIn<RunRows>(Effect.flatMap(withDeletions, ({ sql }) => openRuns(sql))),
				deletions: yield* rowsIn<DeletionRows>(
					Effect.map(withDeletions, ({ deletions }) => deletions)
				),
				here,
				notices: yield* rowsIn<NoticeRows>(
					Effect.flatMap(withDeletions, ({ sql }) => openNotices(sql))
				),
				secretKeys: yield* rowsIn<KeysNote>(Effect.flatMap(connected, openKeysNote)),
				eventsInMemory: false,
				journalOf: (yield* rowsIn<Journals>(
					Effect.map(connected, (sql) => openJournals(sql, model))
				)).of,
				counts: Effect.fnUntraced(function* (asked, most) {
					if (asked.length === 0) return [];
					const { sql } = yield* withDeletions;
					const parts = yield* Effect.forEach(asked, ({ table, selection }, at) =>
						orLeftOut(
							Effect.andThen(
								openFor(selection),
								Effect.map(
									openingOf(table),
									({ atMost }) =>
										sql`SELECT ${at}::int AS "at", few.* FROM (${atMost(selection, most)}) AS few`
								)
							)
						)
					);
					const open = parts.filter((part) => part !== undefined);
					if (open.length === 0) return [];
					const found = yield* plannedWell(
						sql<{ readonly at: number; readonly count: number }>`
							${sql.join(' UNION ALL ', false)(open)}`,
						...asked.map(({ selection }) => selection)
					);
					const counts = new Map(found.map(({ at, count }) => [at, count]));
					return asked.map((_, at) => counts.get(at));
				}, Effect.orDie),
				table: <S extends RecordSchema>(shape: TableShape<S>) =>
					Effect.gen(function* () {
						const opened = yield* onceDone(
							Effect.flatMap(withDeletions, ({ sql }) => openTable(sql, shape, among)).pipe(
								Effect.tap((table) => Effect.sync(() => ready.set(shape.name, table)))
							)
						);
						openings.set(shape.name, opened);
						const use = <A, Failure>(
							ask: (table: Opened) => Effect.Effect<A, Failure>,
							selection: Partial<Selection<AnyRow>> = {},
							beginning?: Sought
						) =>
							Effect.catch(
								Effect.andThen(
									openFor(selection, beginning),
									Effect.flatMap(opened, (table) => plannedWell(ask(table), selection))
								),
								(failure) =>
									failure instanceof CursorRefused ? Effect.fail(failure) : Effect.die(failure)
							) as Effect.Effect<A, Extract<Failure, CursorRefused>>;
						const table: Table<AnyRow> = {
							write: (writes) => use((table) => table.write(writes)),
							page: (chosen, ...asked) => use((table) => table.page(chosen, ...asked), chosen),
							lastCursor: (chosen, ...asked) =>
								use((table) => table.lastCursor(chosen, ...asked), chosen),
							count: (chosen) => use((table) => table.count(chosen), chosen),
							find: (chosen, by, take, beginning) =>
								use((table) => table.find(chosen, by, take, beginning), chosen, beginning),
							tally: (chosen, ...asked) => use((table) => table.tally(chosen, ...asked), chosen),
							amounts: (chosen, ...asked) =>
								use((table) => table.amounts(chosen, ...asked), chosen),
							words: (chosen, ...asked) => use((table) => table.words(chosen, ...asked), chosen),
							amountsInRows: (chosen, ...asked) =>
								use((table) => table.amountsInRows(chosen, ...asked), chosen),
							readings: (chosen, asked) => use((table) => table.readings(chosen, asked), chosen),
							all: (chosen) => use((table) => table.all(chosen), chosen),
							seen: (ids) => use((table) => table.seen(ids)),
							standing: (ids) => use((table) => table.standing(ids))
						};
						return table as unknown as Table<S['Type']>;
					})
			};
		})
	);
