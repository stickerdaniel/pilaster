import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { listening } from './focus.ts';

const OPENING = ['Enter', ' ', 'ArrowDown', 'ArrowUp'];

const showTrigger = ({ key, target }: KeyboardEvent) => {
	if (!OPENING.includes(key) || !(target instanceof Element)) return;
	if (target.matches('[aria-haspopup]'))
		target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};

export const showTriggers = Layer.effectDiscard(
	Effect.map(listening, ({ signal }) =>
		document.addEventListener('keydown', showTrigger, { capture: true, signal })
	)
);
