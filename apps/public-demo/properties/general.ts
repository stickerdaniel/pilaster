import { always, eventually, next, now } from '@antithesishq/bombadil';
import { extract } from '@antithesishq/bombadil/browser';
import { activated, focus } from './focus.ts';

export {
	noConsoleErrors,
	noUncaughtExceptions,
	noUnhandledPromiseRejections
} from '@antithesishq/bombadil/browser/defaults/properties';

const OPEN = 'dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]';

const page = extract(({ document, window }) => {
	const root = document.documentElement;
	const isShown = (element: Element) => {
		const { width, height } = element.getBoundingClientRect();
		return width > 0 && height > 0 && window.getComputedStyle(element).visibility !== 'hidden';
	};
	return {
		isEmpty: (document.body?.innerText ?? '').trim() === '',
		isTooWide: root.scrollWidth > window.innerWidth + 1,
		isLocked: [root, document.body].some(
			(element) => element && `${element.style.overflow}${element.style.overflowX}` !== ''
		),
		isCovered: [...document.querySelectorAll(OPEN)].some(isShown)
	};
});

const endsWithin = (holds: () => boolean, seconds: number) =>
	always(now(holds).implies(eventually(() => !holds()).within(seconds, 'seconds')));

export const pageShowsText = endsWithin(() => page.current.isEmpty, 10);
export const pageFitsItsWidth = endsWithin(() => page.current.isTooWide, 3);
export const pageIsFreeWithoutDialog = endsWithin(
	() => page.current.isLocked && !page.current.isCovered,
	3
);
export const focusSurvivesAButton = always(
	now(() => focus.current.isOnButton).implies(
		next(
			now(() => activated.current && !focus.current.isKept).implies(
				eventually(() => focus.current.isKept).within(2, 'seconds')
			)
		)
	)
);
