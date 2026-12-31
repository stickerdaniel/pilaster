import { loadChoosing } from '#repo/components/internal';
import { loadUse } from '../pages/late-use.ts';
import type * as Late from './late.ts';

let late: typeof Late | undefined;

export const lateCells = () => late;

export const loadCells = async () => {
	const [cells] = await Promise.all([import('./late.ts'), loadChoosing(), loadUse()]);
	return (late ??= cells);
};
