import { expect, test } from 'vitest';
import { withArticle } from './internal.ts';

test.each([
	['room', 'a room'],
	['end', 'an end'],
	['hour', 'an hour'],
	['user', 'a user'],
	['unit price', 'a unit price'],
	['hours', 'hours'],
	['coins per hour', 'coins per hour'],
	['cost in coins', 'a cost in coins'],
	['address', 'an address'],
	['status', 'a status'],
	['series', 'a series']
])('a message asks for %s as "%s"', (noun, asked) => {
	expect(withArticle(noun)).toBe(asked);
});
