const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

export const NEW_KEY = 'C';

export const SEARCH_FIELD = 'search-field';

export const isInSearch = () => {
	const box = document.getElementById(SEARCH_FIELD)?.closest('[role=dialog]');
	return box?.contains(document.activeElement) === true;
};

export const modKey = () => (isMac() ? '⌘' : 'Ctrl');
