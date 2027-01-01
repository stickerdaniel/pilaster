import * as Effect from 'effect/Effect';
import { Mount } from 'effect/ui';

const PRESSED = 'button, a, label';
const HAND = 10;
const PUSHED = 2;

type Point = { readonly x: number; readonly y: number };

const placeOf = (part: HTMLElement): Point => {
	const { left, top } = part.getBoundingClientRect();
	return { x: left, y: top };
};
const between = (one: Point, other: Point) => Math.hypot(one.x - other.x, one.y - other.y);

let press: { readonly part: HTMLElement; readonly place: Point; readonly at: Point } | undefined;

const holdPress = (around: HTMLElement) =>
	Effect.callback<never>(() => {
		const controller = new AbortController();
		const { signal } = controller;
		around.addEventListener(
			'pointerdown',
			({ target, clientX, clientY }) => {
				const part = target instanceof Element && target.closest<HTMLElement>(PRESSED);
				press = part ? { part, place: placeOf(part), at: { x: clientX, y: clientY } } : undefined;
			},
			{ signal }
		);
		around.ownerDocument.addEventListener(
			'click',
			(event) => {
				if (!press || event.detail === 0) return;
				const { part, place, at } = press;
				press = undefined;
				if (event.composedPath().includes(part) || !part.checkVisibility()) return;
				const isStill = between(at, { x: event.clientX, y: event.clientY }) < HAND;
				const slid = between(place, placeOf(part)) > PUSHED;
				if (!isStill || !slid) return;
				(part instanceof HTMLLabelElement ? part.control : part)?.click();
			},
			{ capture: true, signal }
		);
		return Effect.sync(() => controller.abort());
	});

export const HoldPress = Mount.make('HoldPress', {}, holdPress);

export const HoldPressBeside = Mount.make('HoldPressBeside', {}, (marker: HTMLElement) =>
	holdPress(marker.parentElement ?? marker)
);
