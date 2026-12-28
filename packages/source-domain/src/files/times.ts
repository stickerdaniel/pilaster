import { UPLOAD_SECONDS } from './store.ts';

const MINUTE = 60_000;

export const ASKED_WITHIN = 2 * MINUTE;
const LONGEST_UPLOAD = 60 * MINUTE;
const BETWEEN_CLOCKS = 3 * MINUTE;
export const NO_UPLOAD_AFTER =
	ASKED_WITHIN + UPLOAD_SECONDS * 1000 + LONGEST_UPLOAD + BETWEEN_CLOCKS;
export const SWEEP_AFTER = '25 hours';
