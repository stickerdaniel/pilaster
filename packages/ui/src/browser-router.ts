import { BrowserRouter } from 'effect/ui/html';

export const browserRouter = ({ routes }: Pick<BrowserRouter.Options, 'routes'>) =>
	BrowserRouter.layer({
		routes,
		base: routes.base(),
		scroll: false,
		restore: false,
		announce: false
	});
