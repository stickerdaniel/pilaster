import type { PictureShape } from '#repo/core/internal';

export interface Size {
	readonly width: number;
	readonly height: number;
}
export interface Point {
	readonly x: number;
	readonly y: number;
}
export interface Part extends Point, Size {}

export type Corner = readonly [right: boolean, lower: boolean];

export interface Room {
	readonly size: Size;
	readonly shape: PictureShape;
	readonly least: number;
	readonly most: number;
}

const ONE_PIXEL = 1;

const between = (value: number, least: number, most: number) =>
	Math.min(most, Math.max(least, value));

const ratioOf = ({ width, height }: Size) => width / height;

const withWidth = (width: number, shape: PictureShape): Size => ({
	width,
	height: width / ratioOf(shape)
});

const largestIn = (size: Size, shape: PictureShape) =>
	withWidth(Math.min(size.width, size.height * ratioOf(shape)), shape);

export const smallestOf = (shape: PictureShape, leastWidth: number): Size => ({
	width: leastWidth,
	height: Math.round(leastWidth / ratioOf(shape))
});

export const fits = (size: Size, shape: PictureShape) => {
	const { width, height } = largestIn(size, shape);
	return size.width - width <= ONE_PIXEL && size.height - height <= ONE_PIXEL;
};

export const isTooSmall = (size: Size, shape: PictureShape, leastWidth = 0) => {
	const least = smallestOf(shape, leastWidth);
	return size.width < least.width || size.height < least.height;
};

export const roomIn = (size: Size, shape: PictureShape, leastWidth = 0): Room => {
	const most = largestIn(size, shape).width;
	const least = Math.min(most, Math.max(leastWidth, ONE_PIXEL, ratioOf(shape)));
	return { size, shape, least, most };
};

const inside = ({ size }: Room, { x, y, width, height }: Part): Part => ({
	x: between(x, 0, size.width - width),
	y: between(y, 0, size.height - height),
	width,
	height
});

const middleOf = ({ x, y, width, height }: Part): Point => ({
	x: x + width / 2,
	y: y + height / 2
});

export const centredOn = (room: Room, { width, height }: Size, { x, y }: Point) =>
	inside(room, { x: x - width / 2, y: y - height / 2, width, height });

export const firstPart = (room: Room) =>
	centredOn(room, withWidth(room.most, room.shape), {
		x: room.size.width / 2,
		y: room.size.height / 2
	});

export const movedBy = (room: Room, part: Part, by: Point) =>
	inside(room, { ...part, x: part.x + by.x, y: part.y + by.y });

export const resizedTo = (room: Room, part: Part, width: number) =>
	centredOn(room, withWidth(between(width, room.least, room.most), room.shape), middleOf(part));

export const pulledTo = (room: Room, part: Part, [right, lower]: Corner, to: Point): Part => {
	const ratio = ratioOf(room.shape);
	const fixed = {
		x: right ? part.x : part.x + part.width,
		y: lower ? part.y : part.y + part.height
	};
	const free = {
		x: right ? room.size.width - fixed.x : fixed.x,
		y: lower ? room.size.height - fixed.y : fixed.y
	};
	const across = right ? to.x - fixed.x : fixed.x - to.x;
	const down = lower ? to.y - fixed.y : fixed.y - to.y;
	const wanted = ((across * ratio + down) / (ratio * ratio + 1)) * ratio;
	const most = Math.min(free.x, free.y * ratio);
	const { width, height } = withWidth(
		between(wanted, Math.min(room.least, most), most),
		room.shape
	);
	return {
		x: right ? fixed.x : fixed.x - width,
		y: lower ? fixed.y : fixed.y - height,
		width,
		height
	};
};

const FULL = 100;

export const shareOf = ({ least, most }: Room, { width }: Part) =>
	most === least ? FULL : ((width - least) / (most - least)) * FULL;

export const widthAt = ({ least, most }: Room, share: number) =>
	least + ((most - least) * between(share, 0, FULL)) / FULL;

export const isSmallest = ({ least, most }: Room, { width }: Part) =>
	least < most && width - least < ONE_PIXEL / 2;

export const pixelsOf = ({ size, shape }: Room, part: Part): Part => {
	const width = Math.max(1, Math.min(size.width, Math.round(part.width)));
	const height = Math.max(1, Math.min(size.height, Math.round(width / ratioOf(shape))));
	return {
		x: between(Math.round(part.x), 0, size.width - width),
		y: between(Math.round(part.y), 0, size.height - height),
		width,
		height
	};
};
