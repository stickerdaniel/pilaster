import { BrowserRouter } from 'effect/ui/html';

export const browserRouter = ({ routes }: Pick<BrowserRouter.Options, 'routes'>) =>
	BrowserRouter.layer({ routes, scroll: false, restore: false, announce: false });
