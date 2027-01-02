const isBlocked = () => {
	try {
		return !window.localStorage;
	} catch {
		return true;
	}
};

const kept = new Map<string, string>();

const untilReload: Storage = {
	get length() {
		return kept.size;
	},
	key: (index) => [...kept.keys()][index] ?? null,
	getItem: (key) => kept.get(key) ?? null,
	setItem: (key, value) => void kept.set(key, value),
	removeItem: (key) => void kept.delete(key),
	clear: () => kept.clear()
};

if (isBlocked()) Object.defineProperty(window, 'localStorage', { value: untilReload });
