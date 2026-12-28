export const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

export const modKey = () => (isMac() ? '⌘' : 'Ctrl');
