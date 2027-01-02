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
export const waited = extract(({ lastAction }) => lastAction === 'Wait');
