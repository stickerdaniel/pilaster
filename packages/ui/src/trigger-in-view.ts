import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { listening } from './focus.ts';

const OPENING = ['Enter', ' ', 'ArrowDown', 'ArrowUp'];

const isInSight = (element: Element) => {
	const own = element.getBoundingClientRect();
	for (let around = element.parentElement; around; around = around.parentElement) {
		const { top, right, bottom, left } = around.getBoundingClientRect();
		const isSeen = own.bottom > top && own.top < bottom && own.right > left && own.left < right;
		if (!isSeen && getComputedStyle(around).overflow !== 'visible') return false;
	}
	return true;
};

const showTrigger = ({ key, target }: KeyboardEvent) => {
	if (!OPENING.includes(key) || !(target instanceof Element)) return;
	if (target.matches('[aria-haspopup]') && !isInSight(target))
		target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};

export const showTriggers = Layer.effectDiscard(
	Effect.map(listening, ({ signal }) =>
		document.addEventListener('keydown', showTrigger, { capture: true, signal })
	)
);
