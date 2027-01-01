import { afterEach, beforeEach, expect, test, vi } from 'vitest';

beforeEach(() => {
	vi.stubEnv('TZ', 'Europe/Berlin');
	vi.resetModules();
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

const span = (from: string, to: string) => ({
	id: 'one',
	from: new Date(from).getTime(),
	to: new Date(to).getTime()
});

test.each([
	[
		'de-DE',
		['00:00', '14:00'],
		['09:00 – 14:30', 'Mon, 28 Dec, 09:00 – 14:30', 'Thu, 31 Dec, 20:00 – 01:30'],
		'Monday, 28 December'
	],
	[
		'en-US',
		['12 AM', '2 PM'],
		['9am – 2:30pm', 'Mon, Dec 28, 9am – 2:30pm', 'Thu, Dec 31, 8pm – 1:30am'],
		'Monday, December 28'
	]
])(
	'the calendar of a browser in %s counts its hours as its region does',
	async (language, hours, spans, head) => {
		vi.stubGlobal('navigator', { language });
		const times = await import('./times.ts');
		const visit = span('2026-12-28T09:00', '2026-12-28T14:30');
		const night = span('2026-12-31T20:00', '2027-01-01T01:30');
		expect([0, 14].map(times.hourText)).toEqual(hours);
		expect([times.spanText(visit), times.wholeSpanText(visit), times.wholeSpanText(night)]).toEqual(
			spans
		);
		expect(times.headOn('2026-12-28').label).toBe(head);
	}
);
