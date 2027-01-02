import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { Command, Renderer } from 'effect/ui';
import { isInPage, nextFrame } from '../focus.ts';

const LASTS = 250;
const FRAMES = 3;
const CLOSING =
	':is([data-slot=dialog-content][data-shape=dialog], [data-slot=dialog-content][data-shape=panel], [data-slot=drawer-content])[inert]';

const mayMove = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;

const middleOf = ({ left, top, width, height }: DOMRect) => ({
	x: left + width / 2,
	y: top + height / 2
});

const shrink = (surface: Element, target: Element) => {
	const { translate } = getComputedStyle(surface);
	const [from, to] = [surface.getBoundingClientRect(), target.getBoundingClientRect()];
	for (const animation of surface.getAnimations()) animation.cancel();
	const [start, end] = [middleOf(from), middleOf(to)];
	const held = { translate, scale: '1', transformOrigin: 'center' };
	surface.animate(
		[
			{ ...held, transform: 'none', opacity: 1 },
			{ opacity: 1, offset: 0.5 },
			{
				...held,
				transform: `translate(${end.x - start.x}px, ${end.y - start.y}px) scale(${to.width / from.width})`,
				opacity: 0
			}
		],
		{ duration: LASTS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' }
	);
};

const closingSurface = Effect.gen(function* () {
	for (let left = FRAMES; left > 0; left -= 1) {
		const surface = [...document.querySelectorAll(CLOSING)].at(-1);
		if (surface) return surface;
		yield* nextFrame;
	}
	return undefined;
});

export const ShrinkInto = Command.make(
	'ShrinkInto',
	{ args: { ref: Renderer.Ref } },
	Effect.fnUntraced(function* ({ ref }) {
		if (typeof matchMedia === 'undefined' || !mayMove()) return;
		const surface = yield* closingSurface;
		const refs = yield* Renderer.Refs;
		const target = Option.filter(yield* refs.lookup(ref), isInPage);
		if (!surface || Option.isNone(target)) return;
		shrink(surface, target.value);
		yield* Effect.sleep(LASTS);
	})
);
