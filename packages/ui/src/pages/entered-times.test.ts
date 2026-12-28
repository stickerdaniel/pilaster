import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withDay, withEnd, withStart } from './entered-times.ts';

beforeAll(() => vi.stubEnv('TZ', 'Europe/Berlin'));
afterAll(() => vi.unstubAllEnvs());

const at = (start: string, end: string) => ({ start, end });

describe('the times of a small form', () => {
	const talk = at('2026-12-30T14:00', '2026-12-30T15:30');

	it('keep their length when the day or the start changes', () => {
		expect(withDay(talk, '2027-01-04')).toEqual(at('2027-01-04T14:00', '2027-01-04T15:30'));
		expect(withStart(talk, '16:15')).toEqual(at('2026-12-30T16:15', '2026-12-30T17:45'));
	});

	it('end on the next day when the end is not after the start', () => {
		expect(withStart(talk, '23:00')).toEqual(at('2026-12-30T23:00', '2026-12-31T00:30'));
		expect(withEnd(talk, '09:00')).toEqual(at('2026-12-30T14:00', '2026-12-31T09:00'));
		expect(withEnd(talk, '14:00').end).toBe('2026-12-31T14:00');
		expect(withEnd(talk, '14:15').end).toBe('2026-12-30T14:15');
	});

	it('last as long on the day the clock changes', () => {
		const night = at('2026-03-28T01:00', '2026-03-28T04:00');
		expect(withDay(night, '2026-03-29').end).toBe('2026-03-29T05:00');
		expect(withStart(at('2026-03-29T01:00', '2026-03-29T03:00'), '02:30').end).toBe(
			'2026-03-29T04:30'
		);
	});

	it('wait for a part that is still empty', () => {
		const cleared = withStart(talk, '');
		expect(cleared).toEqual(at('2026-12-30T', '2026-12-30T15:30'));
		expect(withStart(cleared, '15:00').end).toBe('2026-12-30T15:30');
		expect(withStart(cleared, '16:00').end).toBe('2026-12-30T17:00');
		const undated = withDay(talk, '');
		expect(undated).toEqual(at('T14:00', 'T15:30'));
		expect(withDay(undated, '2027-01-04')).toEqual(at('2027-01-04T14:00', '2027-01-04T15:30'));
	});
});
