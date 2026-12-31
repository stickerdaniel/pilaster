import { expect, test } from 'vitest';
import { narrowedText } from './narrowed.ts';
import { fields } from './testing/books.ts';

test.each<[string, readonly unknown[], string]>([
	['price', [{ from: 100, to: 120 }], '100.00 to 120.00'],
	['price', [{ from: 1234.5 }], 'from 1,234.50'],
	['price', [{ to: -2.25 }], 'up to -2.25'],
	['price', [{ from: 0, to: 0 }], '0.00'],
	['price', [null], 'none'],
	['price', [null, { to: 5 }, { from: 90 }], 'up to 5.00 or from 90.00 or none'],
	['reading', [{ from: 30, to: 90 }], '30 min to 1 h 30 min'],
	['dueAt', [{ from: '2026-12-01', to: '2026-12-24' }], '1 to 24 Dec 2026'],
	['dueAt', [{ from: '2026-11-30', to: '2026-12-01' }], '30 Nov to 1 Dec 2026'],
	['dueAt', [{ from: '2026-12-24', to: '2027-01-02' }], '24 Dec 2026 to 2 Jan 2027'],
	['dueAt', [{ from: '2026-01-24', to: '2027-01-24' }], '24 Jan 2026 to 24 Jan 2027'],
	['dueAt', [{ from: '2026-12-24', to: '2026-12-24' }], '24 Dec 2026'],
	['dueAt', [{ from: '2026-12-01' }], 'from 1 Dec 2026'],
	['dueAt', ['last 7 days', null], 'last 7 days or none'],
	['summary', [{ contains: '50 % off' }], 'contains "50 % off"'],
	['summary', [null], 'none'],
	['price', [{ not: null }], 'has a value'],
	['dueAt', [{ not: null }], 'has a value'],
	['summary', [{ not: null }], 'has a value']
])('a filter over %s that takes %j reads "%s"', (id, values, words) => {
	const field = fields[id];
	expect(field && narrowedText(field, values)).toBe(words);
});
