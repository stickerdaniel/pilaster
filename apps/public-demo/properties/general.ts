import { always, eventually, next, now } from '@antithesishq/bombadil';
import { activated, focus, isStuck, page } from './cells.ts';

export {
	noConsoleErrors,
	noUncaughtExceptions,
	noUnhandledPromiseRejections
} from '@antithesishq/bombadil/browser/defaults/properties';

const endsWithin = (holds: () => boolean, seconds: number) =>
	always(now(holds).implies(eventually(() => !holds()).within(seconds, 'seconds')));

export const pageShowsText = endsWithin(() => page.current.isEmpty, 10);
export const pageFitsItsWidth = endsWithin(() => page.current.isTooWide, 3);
export const pageIsFreeWithoutDialog = endsWithin(isStuck, 3);
export const focusSurvivesAButton = always(
	now(() => focus.current.isOnButton).implies(
		next(
			now(() => activated.current && !focus.current.isKept).implies(
				eventually(() => focus.current.isKept).within(2, 'seconds')
			)
		)
	)
);
