import { extract, type Action } from '@antithesishq/bombadil/browser';

export const ENTER = 13;
export const SPACE = 32;

const pressed = (action: Action | null, ...codes: readonly number[]) =>
	action !== null &&
	typeof action === 'object' &&
	'PressKey' in action &&
	codes.includes(action.PressKey.code);

export const focus = extract(({ document: { activeElement, body } }) => ({
	isKept: activeElement !== null && activeElement !== body,
	isOnButton: activeElement?.tagName === 'BUTTON',
	name: activeElement?.textContent?.trim() ?? ''
}));
export const activated = extract(({ lastAction }) => pressed(lastAction, ENTER, SPACE));

const OPEN = 'dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]';

const isShown = (element: Element) => {
	const { width, height } = element.getBoundingClientRect();
	return width > 0 && height > 0 && getComputedStyle(element).visibility !== 'hidden';
};
export const shownText = ({ body }: Document) =>
	body && isShown(body) ? body.innerText.trim() : '';

export const page = extract(({ document, window }) => {
	const root = document.documentElement;
	return {
		isEmpty: shownText(document) === '',
		isTooWide: root.scrollWidth > window.innerWidth + 1,
		isLocked: [root, document.body].some(
			(element) => element && `${element.style.overflow}${element.style.overflowX}` !== ''
		),
		isCovered: [...document.querySelectorAll(OPEN)].some(isShown)
	};
});

export const isStuck = () => page.current.isLocked && !page.current.isCovered;
export const isUnsettled = () => page.current.isEmpty || page.current.isTooWide || isStuck();
