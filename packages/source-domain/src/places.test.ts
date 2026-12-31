import { describe, expect, test } from 'vitest';
import { LONGEST_PLACE, placeBetween } from './place-between.ts';
import { placeAt } from './places.ts';

const START = Date.UTC(2026, 0, 1);
const NOW = Date.UTC(2027, 0, 1);

const randomFrom = (seed: number) => {
	let state = seed;
	return (below: number) => {
		state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
		return Math.floor((state / 2 ** 32) * below);
	};
};

interface Placed {
	readonly id: string;
	readonly place: string;
}

const listOf = (length: number): Placed[] =>
	Array.from({ length }, (_, index) => {
		const id = `course-${index}`;
		return { id, place: placeAt(START + Math.floor(index / 3), id) };
	}).sort((a, b) => (a.place < b.place ? -1 : 1));

const shuffled = (length: number, moves: number) => {
	const list = listOf(length);
	const random = randomFrom(7);
	for (let move = 0; move < moves; move += 1) {
		const [moved] = list.splice(random(list.length), 1);
		if (!moved) throw new Error('nothing to move');
		const at = random(list.length + 1);
		const place = placeBetween(list[at - 1]?.place ?? null, list[at]?.place ?? null, {
			id: moved.id,
			now: NOW
		});
		list.splice(at, 0, { id: moved.id, place });
	}
	return list;
};

describe('the place of a record', () => {
	const above = placeAt(START, 'above');
	const below = placeAt(START + 86_400_000, 'below');
	const mover = (move: number) => ({ id: `mover-${move}`, now: NOW });

	const thousand = (step: (gap: readonly [string, string], move: number) => [string, string]) => {
		let gap: [string, string] = [above, below];
		let longest = 0;
		for (let move = 0; move < 1000; move += 1) {
			const place = placeBetween(...gap, mover(move));
			expect(gap[0] < place && place < gap[1]).toBe(true);
			longest = Math.max(longest, place.length);
			const [previous, next] = step([place, place], move);
			gap = [previous || gap[0], next || gap[1]];
		}
		return longest;
	};

	test('1,000 moves into one gap keep a place that the table can sort', () => {
		const longest = {
			behindTheSame: thousand(([place]) => ['', place]),
			eachBehindTheLast: thousand(([place]) => [place, '']),
			fromBothSides: thousand(([place], move) => (move % 2 === 0 ? [place, ''] : ['', place]))
		};
		for (const length of Object.values(longest)) expect(length).toBeLessThanOrEqual(LONGEST_PLACE);
	});

	test('the top and the end take any number of moves without a longer place', () => {
		let [top, end] = [above, below];
		for (let move = 0; move < 10_000; move += 1) {
			const [higher, lower] = [
				placeBetween(null, top, mover(move)),
				placeBetween(end, null, mover(move))
			];
			expect(higher < top && end < lower).toBe(true);
			[top, end] = [higher, lower];
		}
		expect([top.length, end.length]).toEqual([18, 18]);
	});

	test('two people in one gap get two places, and a third record fits between them', () => {
		const places = ['anna', 'bert'].map((id) => placeBetween(above, below, { id, now: NOW }));
		const [first = '', second = ''] = places.toSorted();
		const third = placeBetween(first, second, { id: 'carl', now: NOW });
		expect([above, first, third, second, below]).toEqual(
			[above, first, third, second, below].toSorted()
		);
		expect(new Set([above, first, third, second, below]).size).toBe(5);
	});

	test('two places with nothing between them are refused', () => {
		expect(() => placeBetween(below, above, mover(1))).toThrow('No place lies between');
		expect(() => placeBetween(above, above, mover(1))).toThrow('No place lies between');
	});

	test('5,000 random moves give the order of a plain list', () => {
		const list = shuffled(300, 5000);
		const byPlace = list.toSorted((a, b) => (a.place < b.place ? -1 : 1));
		expect(byPlace).toEqual(list);
		for (const { place } of list) expect(place.length).toBeLessThan(40);
	});
});
