import { expect, test } from 'vitest';
import { nounOf, withArticle, wordsOf } from './internal.ts';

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

test.each([
	['Sizes', 'size'],
	['prizes', 'prize'],
	['waltzes', 'waltz'],
	['boxes', 'box'],
	['entries', 'entry'],
	['spareParts', 'spare part']
])('one of %s is one %s', (name, one) => {
	expect(nounOf(name).one).toBe(one);
});

test.each([
	['id', 'ID'],
	['externalId', 'External ID'],
	['guestIds', 'Guest IDs'],
	['validFrom', 'Valid from'],
	['idea', 'Idea'],
	['IdTaken', 'ID taken']
])('a person reads %s as "%s"', (name, read) => {
	expect(wordsOf(name)).toBe(read);
});
