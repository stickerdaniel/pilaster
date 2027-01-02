import { always, eventually, now } from '@antithesishq/bombadil';
import { extract } from '@antithesishq/bombadil/browser';
import { shownText } from './cells.ts';
import { walkWithout } from './walk.ts';

export * from './general.ts';

const FAILED =
	/did not answer|could not be (?:opened|shown|read)|connection was lost|did not arrive/i;

const shop = extract(({ document }) => ({
	isOpen: document.querySelector('#app main') !== null,
	hasFailed: FAILED.test(shownText(document))
}));

export const serverAnswers = always(() => !shop.current.hasFailed);
export const shopStaysOpen = always(
	now(() => !shop.current.isOpen).implies(
		eventually(() => shop.current.isOpen).within(10, 'seconds')
	)
);

export const walk = walkWithout(['Sign out'], () => !shop.current.isOpen);
