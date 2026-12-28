import type { Kit } from '../pages/kit.ts';
import { createAgainOf } from './create-again.ts';
import { drawFileOf } from './file-input.ts';
import {
	isUnsent,
	onTheirWay,
	pathFor,
	sending,
	unsentIn,
	wayText,
	withArrived
} from './form-uploads.ts';

export const filesFor = (kit: Kit) => ({
	draw: drawFileOf(kit),
	createAgain: createAgainOf(kit),
	sending: sending.bind(undefined, kit),
	pathFor: pathFor.bind(undefined, kit),
	withArrived,
	onTheirWay,
	unsentIn,
	isUnsent,
	wayText
});
export type FormFiles = ReturnType<typeof filesFor>;
