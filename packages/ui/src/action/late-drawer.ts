import type * as Parts from './drawer.ts';

export const NARROW = '(width < 48rem)';

let late: typeof Parts | undefined;

export const lateDrawer = () => late;

export const loadDrawer = async () => {
	late ??= await import('./drawer.ts').catch(() => undefined);
};

export const awaitsDrawer = () => !late && globalThis.matchMedia?.(NARROW).matches === true;

export const loadDrawerHere = () => (awaitsDrawer() ? loadDrawer() : undefined);
