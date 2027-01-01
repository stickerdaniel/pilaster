import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest';
import { orderOf, type ExportRow } from '#repo/core/internal';
import { RecordStore } from './index.ts';
import { openAccounts, plain } from './testing/accounts.ts';
import { startPostgres } from './testing/postgres.ts';
import { held, openBoats, BoatsApi, type Held } from './testing/boats.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const everything = { search: '', filters: {} } as const;
const asked = {
	...everything,
	sort: { by: 'length', descending: false },
	fields: ['name', 'ownerId', 'length', 'berth'],
	after: null
} as const;
const ALL: readonly Held[] = ['session', 'list', 'record', 'export'];

const boat = (id: string, name: string, length: number | null, rest: object = {}) => ({
	id,
	name,
	ownerId: 'ida',
	length,
	price: 50,
	berth: `berth of ${name}`,
	secret: false,
	...rest
});

const BOATS = [
	boat('b', 'Heron', 12),
	boat('A', 'Finch', null),
	boat('c', 'Stork', 8),
	boat('D', 'Raven', 12, { secret: true, price: 700 }),
	boat('e', 'Egret', 30)
];

const opened = Effect.fn(function* (kind: keyof typeof STORES) {
	const as = yield* openBoats(yield* STORES[kind]);
	const office = yield* as('office');
	const ida = yield* office.CreateOwner({ id: 'ida', name: 'Ida' });
	const boats = yield* Effect.forEach(BOATS, (each) => office.CreateBoat(each));
	const atLeast = [ida, ...boats].flatMap(({ commits }) => commits);
	yield* office.BoatExport(asked, { atLeast });
	return { as, office, guest: yield* as('guest', ALL) };
});

type Office = Effect.Success<ReturnType<Awaited<Effect.Success<ReturnType<typeof openBoats>>>>>;
const readAll = Effect.fn(function* (
	client: Office,
	question: Parameters<Office['BoatExport']>[0],
	between: (page: number) => Effect.Effect<unknown, unknown> = () => Effect.void
) {
	const rows: ExportRow[] = [];
	let after: string | null = null;
	for (let page = 1; page === 1 || after !== null; page += 1) {
		const answer: { readonly rows: readonly ExportRow[]; readonly next: string | null } =
			yield* client.BoatExport({ ...question, after });
		rows.push(...answer.rows);
		after = answer.next;
		if (after !== null) yield* between(page);
	}
	return rows
		.map((row) => ({ ...row, value: row.place, id: String(row.record['id']) }))
		.toSorted(orderOf(question.sort.descending));
});
const namesOf = (rows: readonly ExportRow[]) => rows.map(({ record }) => record['name']);

test('an Api serves the export of a resource that declares one, and of no other', () => {
	const names = BoatsApi.serves.flatMap((each) => ('queryName' in each ? [each.queryName] : []));
	expect(names.filter((name) => name.endsWith('Export'))).toEqual(['BoatExport']);
	expectTypeOf<Office>().toHaveProperty('BoatExport');
	expectTypeOf<Office>().not.toHaveProperty('OwnerExport');
});

test.each(ALL)('a person who lacks the right %s alone gets no page', (lacking) =>
	run(
		Effect.gen(function* () {
			const { as } = yield* opened('memory');
			const rights = ALL.filter((right) => right !== lacking);
			const whole = yield* as('whole', ALL);
			expect((yield* whole.BoatExport(asked)).rows).toHaveLength(BOATS.length);
			const client = yield* as(`without ${lacking}`, rights);
			for (const after of [null, 'b'])
				expect(yield* Effect.flip(client.BoatExport({ ...asked, after }))).toMatchObject({
					_tag: 'NotAllowed',
					right: lacking
				});
		})
	)
);

describe.each(Object.keys(STORES) as ReadonlyArray<keyof typeof STORES>)('%s', (kind) => {
	test('the rows are those of the list, in the order of the list', () =>
		run(
			Effect.gen(function* () {
				const { office } = yield* opened(kind);
				for (const narrowed of [
					{},
					{ search: 'er' },
					{ filters: { length: [{ from: 10 }] } },
					{ lens: 'Long' },
					{ lens: 'Long', search: 'e' }
				])
					for (const by of ['name', 'length'] as const)
						for (const descending of [false, true]) {
							const question = { ...everything, ...narrowed, sort: { by, descending } };
							const list = yield* office.BoatPage({ ...question, take: 100, after: null });
							const rows = yield* readAll(office, { ...asked, ...question });
							expect(namesOf(rows)).toEqual(list.entries.map(({ record }) => record.name));
							expect(rows.length).toBeGreaterThan(0);
						}
			})
		));

	test('a row holds the asked fields that this person sees on it, and no other word', () =>
		run(
			Effect.gen(function* () {
				const { guest } = yield* opened(kind);
				const { rows } = yield* guest.BoatExport(asked);
				expect(namesOf(rows)).toEqual(['Finch', 'Heron', 'Stork', 'Egret']);
				expect(rows[0]).toEqual({
					record: {
						id: 'A',
						name: 'Finch',
						ownerId: 'ida',
						length: null,
						berth: 'berth of Finch'
					},
					labels: { ownerId: 'Ida' },
					place: null
				});
				expect(rows[1]).toEqual({
					record: { id: 'b', name: 'Heron', length: 12 },
					labels: {},
					place: 12
				});
				const few = yield* guest.BoatExport({ ...asked, fields: ['name'] });
				expect(few.rows[0]).toEqual({
					record: { id: 'A', name: 'Finch' },
					labels: {},
					place: null
				});
			})
		));

	test('a question that would tell something about a hidden value is refused', () =>
		run(
			Effect.gen(function* () {
				const { guest } = yield* opened(kind);
				const wrong = [
					['price', { fields: ['price'] }],
					['price', { sort: { by: 'price', descending: false } }],
					['price', { filters: { price: [{ from: 100 }] } }],
					['berth', { sort: { by: 'berth', descending: false } }],
					['berth', { filters: { berth: [{ contains: 'Heron' }] } }]
				] as const;
				for (const [field, question] of wrong)
					expect(yield* Effect.flip(guest.BoatExport({ ...asked, ...question }))).toMatchObject({
						_tag: 'FieldUnseen',
						field
					});
				expect(yield* Effect.flip(guest.BoatExport({ ...asked, lens: 'Dear' }))).toMatchObject({
					_tag: 'LensMissing'
				});
				expect((yield* guest.BoatExport({ ...asked, search: 'berth of' })).rows).toEqual([]);
			})
		));

	test('a change between two pages neither doubles nor loses a row that stood there all the time', () =>
		run(
			Effect.gen(function* () {
				const { office } = yield* opened(kind);
				const many = Array.from({ length: 1200 }, (_, index) =>
					boat(`m${String(index).padStart(4, '0')}`, `Many ${index}`, index % 40)
				);
				const made = yield* Effect.forEach(many, (each) => office.CreateBoat(each), {
					concurrency: 20
				});
				yield* office.BoatCount(everything, {
					atLeast: made.flatMap(({ commits }) => commits)
				});
				const rows = yield* readAll(office, asked, (page) =>
					page > 1
						? Effect.void
						: Effect.gen(function* () {
								const done = [
									yield* office.UpdateBoat({ id: 'm0003', revision: 1, changes: { length: 900 } }),
									yield* office.UpdateBoat({ id: 'm1190', revision: 1, changes: { length: 901 } }),
									yield* office.CreateBoat(boat('m0001x', 'New behind', 1)),
									yield* office.CreateBoat(boat('m1190x', 'New ahead', 1)),
									yield* office.ArchiveBoat({ id: 'm1191' })
								];
								yield* office.BoatCount(everything, {
									atLeast: done.flatMap(({ commits }) => commits)
								});
							})
				);
				const names = namesOf(rows);
				const stayed = [...BOATS, ...many].filter(({ id }) => id !== 'm1191');
				expect(names.toSorted()).toEqual(
					[...stayed.map(({ name }) => name), 'New ahead'].toSorted()
				);
				const lengths = rows.map(({ record }) => (record['length'] ?? Infinity) as number);
				expect(lengths).toEqual(lengths.toSorted((a, b) => a - b));
				expect(names.at(-2)).toBe('Many 1190');
				expect(rows.find(({ record }) => record['name'] === 'Many 3')?.place).toBe(3);
			})
		));
});

test('a right that ends between two pages ends the export at the next page', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* opened('memory');
			const client = yield* as('leaves', ALL);
			expect((yield* client.BoatExport(asked)).rows).toHaveLength(BOATS.length);
			for (const lost of ALL) {
				held.set(
					'leaves',
					ALL.filter((right) => right !== lost)
				);
				expect(yield* Effect.flip(client.BoatExport({ ...asked, after: 'b' }))).toMatchObject({
					right: lost
				});
			}
		})
	));

test('a secret has no column, and a request for one is refused', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openAccounts();
			const { commits: atLeast } = yield* ada.CreateAccount({
				id: 'post',
				name: 'Mail',
				password: plain('post', 'Quagmire word')
			} as never);
			const question = {
				search: '',
				filters: {},
				sort: { by: 'id', descending: false },
				after: null
			};
			const { rows } = yield* ada.AccountExport({ ...question, fields: ['name'] } as never, {
				atLeast
			});
			expect(rows.map(({ record }) => record)).toEqual([{ id: 'post', name: 'Mail' }]);
			const refused = yield* Effect.flip(
				ada.AccountExport({ ...question, fields: ['name', 'password'] } as never)
			);
			expect(refused).toMatchObject({ _tag: 'FieldUnseen', field: 'password' });
		})
	));
