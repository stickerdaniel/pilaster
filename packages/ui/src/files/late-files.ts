import type { Kit } from '../pages/kit.ts';
import { drawFileOf } from './file-input.ts';
import { moved, running, started, unfinishedIn, way, withArrived } from './form-uploads.ts';

export const filesFor = (kit: Kit) => ({
	draw: drawFileOf(kit),
	running: running.bind(undefined, kit),
	moved,
	started,
	unfinishedIn,
	way,
	withArrived
});
export type FormFiles = ReturnType<typeof filesFor>;

export { recordFileOf } from './record-file.ts';
