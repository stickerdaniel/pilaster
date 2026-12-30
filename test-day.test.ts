import { setTimeout as pause } from 'node:timers/promises';
import { expect, test } from 'vitest';
import { TODAY } from './test-day.ts';

const MINUTE = 60_000;

test('a test begins on the same day on every day, and its time runs on', async () => {
	const began = Date.now();
	for (const at of [began, new Date().getTime()]) {
		expect(at).toBeGreaterThanOrEqual(TODAY);
		expect(at).toBeLessThan(TODAY + MINUTE);
	}
	await pause(20);
	expect(Date.now()).toBeGreaterThan(began);
});

test('a given date stays as it is', () => {
	expect(new Date(5).getTime()).toBe(5);
	expect(new Date(2027, 0, 31).getDate()).toBe(31);
	expect(new Date()).toBeInstanceOf(Date);
});
