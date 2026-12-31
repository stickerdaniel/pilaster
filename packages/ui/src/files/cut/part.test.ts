import { describe, expect, test } from 'vitest';
import {
	centredOn,
	firstPart,
	fits,
	isSmallest,
	isTooSmall,
	movedBy,
	pixelsOf,
	pulledTo,
	resizedTo,
	roomIn,
	shareOf,
	smallestOf,
	widthAt
} from './part.ts';

const CARD = { width: 3, height: 2 };
const BENCH = { width: 1600, height: 900 };
const DOOR = { width: 900, height: 1200 };

const roomFor = (size = BENCH, leastWidth = 600) => roomIn(size, CARD, leastWidth);

describe('the part that a person starts with', () => {
	test('is the largest one, from the centre', () => {
		expect(firstPart(roomFor(BENCH))).toEqual({ x: 125, y: 0, width: 1350, height: 900 });
		expect(firstPart(roomFor(DOOR))).toEqual({ x: 0, y: 300, width: 900, height: 600 });
	});

	test.each([
		[3600, 2400, true],
		[1000, 667, true],
		[1001, 667, true],
		[1600, 900, false],
		[2400, 3600, false],
		[1010, 667, false]
	])('is not asked for when %s x %s pixels have the shape: %s', (width, height, has) => {
		expect(fits({ width, height }, CARD)).toBe(has);
	});

	test.each([
		[600, 400, false],
		[4000, 399, true],
		[599, 4000, true]
	])('%s x %s pixels are too few for 600 x 400: %s', (width, height, isSmall) => {
		expect(isTooSmall({ width, height }, CARD, 600)).toBe(isSmall);
		expect(isTooSmall({ width, height }, CARD)).toBe(false);
	});
});

describe('the part stays inside the photo and keeps its shape', () => {
	const start = { x: 100, y: 100, width: 900, height: 600 };

	test('when a person moves it', () => {
		const room = roomFor();
		expect(movedBy(room, start, { x: 50, y: -20 })).toEqual({ ...start, x: 150, y: 80 });
		expect(movedBy(room, start, { x: 9999, y: 9999 })).toEqual({ ...start, x: 700, y: 300 });
		expect(centredOn(room, start, { x: 0, y: 0 })).toEqual({ ...start, x: 0, y: 0 });
	});

	test.each([
		['the lower right', [true, true], { x: 850, y: 600 }, { x: 100, y: 100, width: 750 }],
		['the upper left', [false, false], { x: 250, y: 200 }, { x: 250, y: 200, width: 750 }],
		['the upper right', [true, false], { x: 850, y: 200 }, { x: 100, y: 200, width: 750 }],
		['the lower left', [false, true], { x: 250, y: 600 }, { x: 250, y: 100, width: 750 }],
		['one', [true, true], { x: 675, y: 700 }, { x: 100, y: 100, width: 675 }]
	] as const)('when a person drags %s corner', (_, corner, to, expected) => {
		const height = (expected.width / 3) * 2;
		expect(pulledTo(roomFor(), start, corner, to)).toEqual({ ...expected, height });
	});

	test('when a corner goes beyond the edge or below the smallest part', () => {
		const room = roomFor();
		expect(pulledTo(room, start, [true, true], { x: 9999, y: 9999 })).toMatchObject({
			x: 100,
			y: 100,
			width: 1200
		});
		expect(pulledTo(room, start, [true, true], { x: 0, y: 0 }).width).toBe(600);
	});

	test('when a person changes its size around its middle', () => {
		const room = roomFor();
		expect(resizedTo(room, start, 600)).toEqual({ x: 250, y: 200, width: 600, height: 400 });
		expect(resizedTo(room, start, 1)).toMatchObject({ width: 600 });
		expect(resizedTo(room, start, 5000)).toEqual({ x: 0, y: 0, width: 1350, height: 900 });
	});
});

describe('the slider', () => {
	test('goes from the smallest part to the largest', () => {
		const room = roomFor();
		expect([0, 50, 100].map((share) => widthAt(room, share))).toEqual([600, 975, 1350]);
		expect(shareOf(room, firstPart(room))).toBe(100);
		expect(isSmallest(room, resizedTo(room, firstPart(room), 0))).toBe(true);
		expect(isSmallest(room, firstPart(room))).toBe(false);
	});

	test('stands at the end when the photo has one size alone', () => {
		const room = roomFor({ width: 600, height: 500 });
		expect(shareOf(room, firstPart(room))).toBe(100);
		expect(isSmallest(room, firstPart(room))).toBe(false);
	});

	test('goes down to one pixel when the project names no smallest part', () => {
		const room = roomIn(BENCH, CARD);
		expect(pixelsOf(room, resizedTo(room, firstPart(room), 0))).toMatchObject({
			width: 2,
			height: 1
		});
	});
});

test('the cut has whole pixels inside the photo, in the shape', () => {
	const room = roomFor({ width: 1601, height: 901 });
	const cut = pixelsOf(room, firstPart(room));
	expect(cut).toEqual({ x: 125, y: 0, width: 1352, height: 901 });
	expect(fits(cut, CARD)).toBe(true);
	expect(smallestOf({ width: 16, height: 9 }, 500)).toEqual({ width: 500, height: 281 });
});
