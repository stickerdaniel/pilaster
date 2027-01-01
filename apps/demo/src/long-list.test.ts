import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import type { After } from '#repo/core/internal';
import { openTable, RecordStore } from '#repo/source-domain';
import { Stretch } from '#repo/ui/internal';

const Order = Schema.Struct({ id: Schema.String, name: Schema.String });
type Order = typeof Order.Type;
type Long = Stretch.Stretch<Order>;

const shape = {
	name: 'Orders',
	schema: Order,
	search: ['name'],
	filters: [],
	sorts: ['name']
} as const;
const EVERYTHING = { where: {} };
const TAKE = 100;
const IN_VIEW = 12;

const five = (at: number) => String(at).padStart(5, '0');
const idsOf = (rows: readonly Order[]) => rows.map(({ id }) => id);

const randomFrom = (seed: number) => {
	let state = seed;
	return (below: number) => {
		state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
		return Math.floor((state / 2_147_483_648) * below);
	};
};

const openList = Effect.fnUntraced(function* (
	count: number,
	descending = false,
	nameAt = (at: number) => `Order ${five(at * 7)}`
) {
	const table = yield* Effect.provide(openTable(shape), RecordStore.layerMemory);
	const sort = { by: 'name', descending };
	const stored = new Map<string, Order>();
	const versions = new Map<string, number>();
	const touched = new Set<string>();
	const writeOf = (id: string, row: Order | null) => {
		const seq = (versions.get(id) ?? 0) + 1;
		versions.set(id, seq);
		touched.add(id);
		if (row) stored.set(id, row);
		else stored.delete(id);
		return { id, row, stream: id, seq };
	};
	const put = (id: string, name: string | null) =>
		Effect.suspend(() => table.write([writeOf(id, name === null ? null : { id, name })]));
	yield* table.write(
		Array.from({ length: count }, (_, at) => {
			const id = `o-${five(at)}`;
			return writeOf(id, { id, name: nameAt(at) });
		})
	);

	let long: Long = Stretch.START;
	let first = 0;
	let answers = new Map<string, Stretch.Answer<Order>>();
	let requests = 0;
	let known = count;
	let isCounted = true;

	const inOrder = () => {
		const rows = [...stored.values()].toSorted((one, other) =>
			`${one.name} ${one.id}` < `${other.name} ${other.id}` ? -1 : 1
		);
		return descending ? rows.toReversed() : rows;
	};

	const settle = Effect.fnUntraced(function* (meanwhile: Effect.Effect<void> = Effect.void) {
		const total = isCounted ? yield* table.count(EVERYTHING) : known;
		known = total;
		const last = yield* table.lastCursor(EVERYTHING, sort, TAKE);
		const nameOf = (ask: After) => JSON.stringify(ask);
		for (let turn = 0; turn < 30; turn += 1) {
			const next = Stretch.followed(
				long,
				long.asks.map((ask) => answers.get(nameOf(ask))),
				{ total, last }
			);
			const isStill = next === long;
			long = next;
			answers = new Map(
				long.asks.flatMap((ask) => {
					const answer = answers.get(nameOf(ask));
					return answer ? [[nameOf(ask), answer] as const] : [];
				})
			);
			const ask = long.asks.find((ask) => !answers.has(nameOf(ask)));
			if (ask === undefined) {
				if (isStill) return total;
				continue;
			}
			requests += 1;
			answers.set(nameOf(ask), yield* Effect.orDie(table.page(EVERYTHING, sort, ask, TAKE)));
			yield* meanwhile;
		}
		throw new Error('The list asks without an end.');
	});

	const topRow = () => Stretch.rowsIn(long)[first - long.at]?.id;

	const follow = Effect.fnUntraced(function* (meanwhile?: Effect.Effect<void>) {
		for (let turn = 0; turn < 30; turn += 1) {
			const top = topRow();
			const total = yield* settle(meanwhile);
			const at = idsOf(Stretch.rowsIn(long)).indexOf(top ?? '');
			if (at >= 0 && !long.shown?.moved.has(top ?? '')) first = long.at + at;
			first = Math.max(Math.min(first, Stretch.countIn(long, total) - IN_VIEW), 0);
			const view = { first, last: first + IN_VIEW - 1, still: true };
			const next = Stretch.moved(long, view, total);
			if (next === long) return;
			long = next;
		}
		throw new Error('The list moves without an end.');
	});

	yield* follow();

	return {
		put,
		stored,
		touched,
		inOrder,
		first: () => first,
		rows: () => Stretch.rowsIn(long),
		at: () => long.at,
		requests: () => requests,
		holdCount: () => {
			isCounted = false;
		},
		show: (row: number, meanwhile?: Effect.Effect<void>) =>
			Effect.suspend(() => {
				first = Math.max(Math.min(row, known - IN_VIEW), 0);
				long = Stretch.moved(long, { first, last: first + IN_VIEW - 1, still: true }, known);
				return follow(meanwhile);
			}),
		refresh: (meanwhile?: Effect.Effect<void>) =>
			Effect.suspend(() => {
				answers = new Map();
				return follow(meanwhile);
			})
	};
});

const run = <A>(effect: Effect.Effect<A, never, never>) => Effect.runPromise(effect);

test('a page at a place is one request, and a row removed above it loses no row on the way on and back', () =>
	run(
		Effect.gen(function* () {
			const list = yield* openList(10_000);
			const before = list.requests();
			yield* list.show(5000);
			expect(list.requests() - before).toBe(1);
			expect(list.rows()[5000 - list.at()]?.id).toBe('o-05000');

			yield* list.show(4900);
			expect(list.rows()[0]?.id).toBe(`o-${five(list.at())}`);
			yield* list.show(5000);

			yield* list.put('o-00003', null);
			yield* list.refresh();
			const drawn: string[] = [];
			const draw = () => {
				const from = list.first() - list.at();
				drawn.push(...idsOf(list.rows().slice(from, from + IN_VIEW)));
				expect(new Set(idsOf(list.rows())).size).toBe(list.rows().length);
			};
			for (let step = 0; step < 30; step += 1) {
				yield* list.show(list.first() + 10);
				draw();
			}
			for (let step = 0; step < 41; step += 1) {
				yield* list.show(list.first() - 10);
				draw();
			}
			const seen = new Set(drawn);
			const wanted = Array.from({ length: 400 }, (_, at) => `o-${five(4900 + at)}`);
			expect(wanted.filter((id) => !seen.has(id))).toEqual([]);
		})
	));

test('a person who scrolls 100,000 names finds those with marks beside the same letters without them', () =>
	run(
		Effect.gen(function* () {
			const names = ['Arzt', 'Ärzt', 'ARZT', 'ärzt'];
			const list = yield* openList(100_000, false, (at: number) => `${names[at % 4]} ${five(at)}`);
			for (const row of [60_000, 60_080, 60_160, 60_050, 99_988]) {
				yield* list.show(row);
				const from = row - list.at();
				const seen = idsOf(list.rows().slice(from, from + IN_VIEW));
				expect(seen).toEqual(Array.from({ length: IN_VIEW }, (_, at) => `o-${five(row + at)}`));
			}
		})
	));

test('the row at the upper edge stays there when many rows come or go above it', () =>
	run(
		Effect.gen(function* () {
			const list = yield* openList(3000);
			yield* list.show(2000);
			const top = () => list.rows()[list.first() - list.at()]?.id;
			for (let at = 0; at < 150; at += 1) yield* list.put(`new-${at}`, `Order ${five(at)}`);
			yield* list.refresh();
			expect(top()).toBe('o-02000');
			for (let at = 0; at < 300; at += 1) yield* list.put(`o-${five(at)}`, null);
			yield* list.refresh();
			expect(top()).toBe('o-02000');
		})
	));

test('a list that gets shorter than the place a person goes to shows its last page, before its count is there', () =>
	run(
		Effect.gen(function* () {
			const list = yield* openList(1000);
			for (let at = 300; at < 1000; at += 1) yield* list.put(`o-${five(at)}`, null);
			list.holdCount();
			yield* list.show(900);
			expect(idsOf(list.rows()).at(-1)).toBe('o-00299');
		})
	));

test('no row is missing between two that are drawn and none stands twice while others change the list', () =>
	run(
		Effect.gen(function* () {
			const random = randomFrom(7);
			for (let walk = 0; walk < 16; walk += 1) {
				const list = yield* openList(1500, walk % 2 === 1);
				const change = Effect.suspend(() => {
					const rows = list.rows();
					const near = rows[random(rows.length)]?.id;
					const id = near !== undefined && random(2) ? near : `o-${five(random(1700))}`;
					const isRemoved = list.stored.has(id) && random(3) === 0;
					return list.put(id, isRemoved ? null : `Order ${five(random(10_500))}`);
				});
				const sometimes = Effect.suspend(() => (random(3) === 0 ? change : Effect.void));
				for (let step = 0; step < 48; step += 1) {
					const said = `walk ${walk}, step ${step}`;
					const top = list.rows()[list.first() - list.at()]?.id ?? '';
					list.touched.clear();
					for (let left = random(6); left > 0; left -= 1) yield* change;
					if (walk % 8 === 7 && step === 24)
						for (const id of [...list.stored.keys()].slice(0, 1100)) yield* list.put(id, null);
					yield* list.refresh(sometimes);
					if (!list.touched.has(top)) expect(idsOf(list.rows()), said).toContain(top);

					const kind = random(10);
					const by = random(kind === 0 ? 1500 : 60);
					yield* list.show(kind === 0 ? by : list.first() + (kind < 6 ? by : -by), sometimes);
					const between = (rows: readonly Order[]) => {
						const [start, end] = [rows[0]?.id, rows.at(-1)?.id];
						const ids = idsOf(list.inOrder());
						return ids.slice(ids.indexOf(start ?? ''), ids.indexOf(end ?? '') + 1);
					};
					const steady = list.rows().filter(({ id }) => !list.touched.has(id));
					const drawn = new Set(idsOf(steady));
					const missing = between(steady).filter((id) => !drawn.has(id) && !list.touched.has(id));
					expect(missing, said).toEqual([]);
					expect(new Set(idsOf(list.rows())).size, said).toBe(list.rows().length);

					yield* list.refresh();
					const rows = list.rows();
					expect(idsOf(rows), said).toEqual(between(rows));
					const [isStart, isEnd] = [
						rows[0]?.id === list.inOrder()[0]?.id,
						rows.at(-1)?.id === list.inOrder().at(-1)?.id
					];
					expect(list.at() === 0, said).toBe(isStart);
					if (isEnd) expect(list.at() + rows.length, said).toBe(list.stored.size);
					const below = list.first() - list.at() + IN_VIEW;
					expect(list.first(), said).toBeGreaterThanOrEqual(list.at());
					expect(below, said).toBeLessThanOrEqual(rows.length);
				}
			}
		})
	));
