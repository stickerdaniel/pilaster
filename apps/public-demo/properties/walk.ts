import type { ActionGenerator } from '@antithesishq/bombadil';
import { actions, weighted, type ActionTemplate } from '@antithesishq/bombadil/browser';
import {
	clicks,
	hovers,
	inputs,
	navigation,
	scroll,
	viewports
} from '@antithesishq/bombadil/browser/defaults/actions';
import { activated, ENTER, focus, isUnsettled, page, SPACE } from './cells.ts';

const TAB = 9;
const ESCAPE = 27;

const press = (...codes: readonly number[]) =>
	actions(() => codes.map((code) => ({ PressKey: { code } })));
const wait = actions(() => ['Wait']);

export const walkWithout = (
	left: readonly string[],
	isWaiting: () => boolean
): ActionGenerator<ActionTemplate> => {
	let isFocusLost = false;
	const holds = () => {
		isFocusLost = !focus.current.isKept && (activated.current || isFocusLost);
		return isFocusLost || isUnsettled() || isWaiting();
	};
	const mayClick = (action: ActionTemplate) =>
		typeof action === 'string' ||
		!('Click' in action) ||
		!left.includes(action.Click.fingerprint.textContent?.trim() ?? '');
	const roam = weighted([
		[100, clicks.filter(mayClick)],
		[60, inputs],
		[5, hovers],
		[10, scroll],
		[10, navigation],
		[4, viewports.when(() => !page.current.isCovered)],
		[8, press(ESCAPE)],
		[40, press(TAB)],
		[
			40,
			press(ENTER, SPACE).when(() => focus.current.isOnButton && !left.includes(focus.current.name))
		]
	]);
	return weighted([
		[1, roam.when(() => !holds())],
		[1, wait.when(holds)]
	]);
};
