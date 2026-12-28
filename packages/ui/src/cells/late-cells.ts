import type * as Late from './late.ts';

let late: typeof Late | undefined;

export const lateCells = () => late;

export const loadCells = async () => (late ??= await import('./late.ts'));
