import { expect, test } from 'vitest';
import { narrowedText } from './narrowed.ts';
import { fields } from './testing/books.ts';

test.each<[string, readonly unknown[], string]>([
	['price', [{ from: 100, to: 120 }], 'Price 100.00 to 120.00'],
	['price', [{ from: 1234.5 }], 'Price from 1,234.50'],
	['price', [{ to: -2.25 }], 'Price up to -2.25'],
	['price', [{ from: 0, to: 0 }], 'Price 0.00'],
	['price', [null], 'No price'],
	['price', [null, { to: 5 }, { from: 90 }], 'Price up to 5.00 or from 90.00 or no price'],
	['reading', [{ from: 30, to: 90 }], 'Reading 30 min to 1 h 30 min'],
	['dueAt', [{ from: '2026-12-01', to: '2026-12-24' }], 'Due at 1 to 24 Dec 2026'],
	['dueAt', [{ from: '2026-11-30', to: '2026-12-01' }], 'Due at 30 Nov to 1 Dec 2026'],
	['dueAt', [{ from: '2026-12-24', to: '2027-01-02' }], 'Due at 24 Dec 2026 to 2 Jan 2027'],
	['dueAt', [{ from: '2026-01-24', to: '2027-01-24' }], 'Due at 24 Jan 2026 to 24 Jan 2027'],
	['dueAt', [{ from: '2026-12-24', to: '2026-12-24' }], 'Due at 24 Dec 2026'],
	['dueAt', [{ from: '2026-12-01' }], 'Due at from 1 Dec 2026'],
	['dueAt', ['last 7 days', null], 'Due at last 7 days or no due at'],
	['summary', [{ contains: '50 % off' }], 'Summary contains 50 % off'],
	['summary', [null], 'No summary']
])('a filter over %s that takes %j reads "%s"', (id, values, words) => {
	const field = fields[id];
	expect(field && narrowedText(field, values)).toBe(words);
});
