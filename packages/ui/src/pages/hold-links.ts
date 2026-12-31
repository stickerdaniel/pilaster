import * as Effect from 'effect/Effect';
import { Command } from 'effect/ui';
import { listening } from '../focus.ts';

const FOLLOWED = 'a[href]:not([target], [download])';
const LONGEST = '1 second';

const linkOf = ({ target, button, ctrlKey, metaKey, shiftKey, altKey }: MouseEvent) =>
	button === 0 && !ctrlKey && !metaKey && !shiftKey && !altKey && target instanceof Element
		? target.closest<HTMLAnchorElement>(FOLLOWED)
		: null;

const linkPressedUntilArrival = Effect.scoped(
	Effect.gen(function* () {
		const { signal } = yield* listening;
		let pressed: HTMLAnchorElement | undefined;
		const hold = (event: MouseEvent) => {
			const link = linkOf(event);
			if (!link) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			pressed = link;
		};
		addEventListener('click', hold, { capture: true, signal });
		yield* Effect.callback<void>((resume) =>
			addEventListener('popstate', () => resume(Effect.void), { once: true, signal })
		).pipe(Effect.timeoutOption(LONGEST));
		return pressed;
	})
);

export const HoldLinks = Command.make('HoldLinks', {}, () =>
	typeof document === 'undefined'
		? Effect.void
		: Effect.map(linkPressedUntilArrival, (link) => link?.click())
);
