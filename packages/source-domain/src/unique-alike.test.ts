import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { layerPostgres } from './postgres.ts';
import { RecordStore } from './store.ts';
import { printOf } from './taken.ts';
import { openPlaces } from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const Row = Schema.Struct({ id: Schema.String, email: Schema.String });
const LETTERS = ['a', 'B', '@', '\u00DF', '\u0130', '\u03A3', '\u212A', '\uAC00', '\u{1F600}'];
const MARKS = ['o\u0308', '\u0301', '\u200B', '\u{10FFFF}', '\0', '\uD83D', '\uFB01'];
const EDGES = [' ', '\u00A0', '\u3000', '\uFEFF', '\u2764\uFE0F', '\uFF20', '\uE000'];
const PARTS = [...LETTERS, ...MARKS, ...EDGES];

const texts = (count: number) => {
	let seed = 7;
	const next = (most: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % most;
	return Array.from({ length: count }, (_, at) =>
		Array.from({ length: 1 + next(at % 8 === 0 ? 180 : 7) }, () => PARTS[next(PARTS.length)]).join(
			''
		)
	);
};
const typedAs = (text: string) => [
	text.trim(),
	text.toUpperCase(),
	text.normalize('NFD'),
	text.normalize('NFC').toLowerCase(),
	` ${text}\u2003`
];
const printed = (email: string) => printOf({ field: 'email', isExact: false }, { email });

test.each([
	['memory', () => Effect.succeed(RecordStore.layerMemory)],
	['Postgres', () => Effect.map(openPlaces(postgres), ({ database }) => layerPostgres(database))]
])('%s finds each old value that reads like the typed one', (_, open) =>
	Effect.gen(function* () {
		const store = Context.get(yield* Layer.build(yield* open()), RecordStore);
		const table = yield* store.table({
			name: 'Members',
			schema: Row,
			search: [],
			filters: [],
			sorts: ['email'],
			unique: ['email']
		});
		const rows = texts(200).map((email, at) => ({ id: `m${at}`, email }));
		yield* table.write(rows.map((row) => ({ id: row.id, row, stream: `Row/${row.id}`, seq: 1 })));
		const pairs = rows.flatMap(({ id, email }) =>
			typedAs(email)
				.filter((typed) => printed(typed) !== undefined && printed(typed) === printed(email))
				.map((typed) => ({ id, typed }))
		);
		expect(pairs.length).toBeGreaterThan(500);
		const lost = yield* Effect.filter(
			pairs,
			({ id, typed }) =>
				Effect.map(
					table.all({ where: {}, alike: { email: typed } }),
					(found) => !found.some((row) => row.id === id)
				),
			{ concurrency: 8 }
		);
		expect(lost).toEqual([]);
	}).pipe(Effect.scoped, Effect.runPromise)
);
