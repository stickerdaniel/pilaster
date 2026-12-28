import type { Kit } from '../pages/kit.ts';
import { createAgainOf } from './create-again.ts';
import { drawFileOf } from './file-input.ts';
import {
	moved,
	running,
	started,
	unanswered,
	unfinishedIn,
	way,
	withArrived
} from './form-uploads.ts';

export const filesFor = (kit: Kit) => ({
	draw: drawFileOf(kit),
	createAgain: createAgainOf(kit),
	running: running.bind(undefined, kit),
	moved,
	started,
	unanswered,
	unfinishedIn,
	way,
	withArrived
});
export type FormFiles = ReturnType<typeof filesFor>;

export { recordFileOf } from './record-file.ts';
