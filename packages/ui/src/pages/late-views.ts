import type * as SavedViews from './saved-views.ts';

let late: typeof SavedViews | undefined;

export const lateViews = () => late;

export const loadViews = async () => {
	late ??= await import('./saved-views.ts').catch(() => undefined);
};

export const VIEWS = 'views';
export const TEAM = 'views.team';
export const OPENED_VIEWS = 'views.opened';
export const OF_VIEWS = [VIEWS, TEAM, OPENED_VIEWS] as const;
