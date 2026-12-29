import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';

const OPENING = ['Enter', ' ', 'ArrowDown', 'ArrowUp'];

const showTrigger = ({ key, target }: KeyboardEvent) => {
	if (!OPENING.includes(key) || !(target instanceof Element)) return;
	if (target.matches('[aria-haspopup]'))
		target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
};

export const showTriggers = Layer.effectDiscard(
	Effect.acquireRelease(
		Effect.sync(() => document.addEventListener('keydown', showTrigger, true)),
		() => Effect.sync(() => document.removeEventListener('keydown', showTrigger, true))
	)
);
