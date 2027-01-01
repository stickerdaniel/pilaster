import * as Effect from 'effect/Effect';
import { generateFixtures } from '../fixtures.ts';

const MONDAY_NOON = Date.UTC(2027, 0, 4, 12);

export const generateRecords = (reference = MONDAY_NOON) =>
	Effect.map(generateFixtures(reference, 1000), ({ set: quotedSet, manifest }) => ({
		set: { ...quotedSet, quotes: [] },
		quotedSet,
		manifest
	}));
