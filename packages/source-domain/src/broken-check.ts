import * as Cause from 'effect/Cause';

export const BROKEN = 'A check of the schema broke';

const thrownIn = (defect: unknown) =>
	defect instanceof Error && Cause.isCause(defect.cause) ? Cause.squash(defect.cause) : defect;

export const brokenBy = (defect: unknown) => `${BROKEN}: ${String(thrownIn(defect))}`;
