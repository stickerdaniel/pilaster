import { afterEach, beforeEach, expect, test, vi } from 'vitest';

beforeEach(() => {
	vi.stubEnv('TZ', 'Europe/Berlin');
	vi.resetModules();
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

const MORNING = Date.UTC(2026, 11, 11, 6, 45);
const plain = (text: string) => text.replaceAll('\u202f', ' ');

const timesIn = async (language: string | undefined) => {
	vi.stubGlobal('navigator', { language });
	return import('./time.ts');
};

const US = {
	moment: 'Dec 11, 2026, 7:45 AM',
	full: 'Fri, Dec 11, 2026, 7:45 AM',
	earlier: 'Dec 11, 7:45 AM',
	clock: '7:45 AM',
	day: 'Dec 11, 2026',
	shortDay: 'Dec 11'
};
const DAY_FIRST = {
	moment: '11 Dec 2026, 07:45',
	full: 'Fri, 11 Dec 2026, 07:45',
	earlier: '11 Dec, 07:45',
	clock: '07:45',
	day: '11 Dec 2026',
	shortDay: '11 Dec'
};

test.each([
	['en-US', US],
	['en-GB', DAY_FIRST],
	['de-DE', DAY_FIRST],
	['de', DAY_FIRST],
	['en', US],
	['xx', US],
	[undefined, US],
	['not a language', US]
])('a browser in %s reads days and times in the form of its region', async (language, form) => {
	const times = await timesIn(language);
	expect({
		moment: plain(times.dayAndTime(MORNING)),
		full: plain(times.fullTime(MORNING)),
		earlier: plain(times.pastTime(MORNING, Date.UTC(2026, 11, 28))),
		clock: plain(times.timeOfDay('07:45')),
		day: times.mediumDay('2026-12-11'),
		shortDay: times.pastDay(MORNING, Date.UTC(2026, 11, 28))
	}).toEqual(form);
});

test('the words stay English in every region', async () => {
	const times = await timesIn('fr-FR');
	expect(times.fullDay('2026-05-06')).toMatch(/^Wed,? 6 May 2026$/);
	expect(times.timeSince(MORNING, MORNING + 3 * 3_600_000)).toBe('3 hours ago');
});
