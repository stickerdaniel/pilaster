import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import * as TestClock from 'effect/testing/TestClock';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { BookTable, fields } from './testing/books.ts';
import { zoneNamed } from './time.ts';

const NOW = Date.UTC(2027, 0, 4, 12);
const HOUR = 3_600_000;

afterEach(() => vi.unstubAllGlobals());

type Book = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const show = Effect.fn(function* (book: Book, labels: Readonly<Record<string, string>> = {}) {
	const blank = Object.fromEntries(Object.keys(fields).map((id) => [id, null]));
	const context = yield* Layer.build(Layer.provideMerge(TestHost.layer(), TestClock.layer()));
	const play = yield* Effect.provideContext(
		HtmlPlay.make(BookTable, { books: [{ ...blank, ...book }], labels, now: NOW }),
		context
	);
	const part = (id: string, how: 'cell' | 'display') => Locator.attr('data-part', `${id}-${how}-0`);
	const textOf = (locator: Parameters<typeof play.root.all>[0]) =>
		play.root.all(locator).map(Locator.textOf);
	return {
		...play,
		cell: (id: string) => textOf(part(id, 'cell'))[0],
		display: (id: string) => textOf(part(id, 'display'))[0],
		initials: (id: string) =>
			textOf(Locator.inside(part(id, 'cell'), Locator.attr('data-slot', 'avatar-fallback')))[0],
		inCell: (id: string, inner: Parameters<typeof play.root.all>[0]) =>
			Locator.inside(part(id, 'cell'), inner),
		wait: Effect.provideContext(TestClock.adjust('2 seconds'), context)
	};
});

test.each([
	['Grace Brewster Hopper', 'GH', 'Grace Brewster Hopper'],
	['Ada', 'A', 'Ada'],
	['jane.doe@example.com', 'J', 'jane.doe@example.com'],
	['', '?', '7']
])('a person the source calls "%s" shows the initials %s', (label, initials, shown) =>
	run(
		Effect.gen(function* () {
			const book = yield* show({ authorId: '7' }, { authorId: label });
			expect(book.initials('authorId')).toBe(initials);
			expect(book.cell('authorId')).toBe(`${initials}${shown}`);
			expect(book.display('authorId')).toBe(`${initials}${shown}`);
		})
	)
);

test('a time that is shown by its age says how long ago it was', () =>
	run(
		Effect.gen(function* () {
			const book = yield* show({ changedAt: NOW - 3 * HOUR, dueAt: NOW - 3 * HOUR });
			expect(book.cell('changedAt')).toBe('3 hours ago');
			expect(book.display('changedAt')).toMatch(/^Jan 4, .*3 hours ago$/);
			expect(book.cell('dueAt')).toMatch(/^Jan 4, 2027, /);
			expect(book.display('dueAt')).toMatch(/^Mon, Jan 4, 2027, /);
		})
	));

test('a time that the clock of the server puts just ahead counts as this minute', () =>
	run(
		Effect.gen(function* () {
			const book = yield* show({ changedAt: NOW + 40_000 });
			expect(book.cell('changedAt')).toBe('this minute');
			expect(book.display('changedAt')).toMatch(/^Jan 4, .*this minute$/);
		})
	));

test('a time that is still to come has its day alone', () =>
	run(
		Effect.gen(function* () {
			const book = yield* show({ changedAt: NOW + 26 * HOUR });
			expect(book.cell('changedAt')).toMatch(/^Jan 5, 2027, [^a-z]*$/);
			expect(book.display('changedAt')).toMatch(/^Jan 5, [^a-z]*$/);
		})
	));

test('a badge has the words of its choice and the look the schema names', () =>
	run(
		Effect.gen(function* () {
			for (const [state, words, look] of [
				['available', 'Available', 'text-success-text'],
				['lent', 'Lent', 'text-warning-text'],
				['sold', 'Sold', 'text-secondary-foreground']
			] as const) {
				const book = yield* show({ state });
				expect(book.cell('state')).toBe(words);
				yield* book
					.expect(book.inCell('state', Locator.attr('data-slot', 'badge')))
					.toHaveAttribute('class', new RegExp(look));
			}
		})
	));

test('numbers, choices and yes or no read as words, and an empty value is a dash', () =>
	run(
		Effect.gen(function* () {
			const book = yield* show({ pages: 1240, reserved: false, cover: 'hardcover' });
			expect(['pages', 'reserved', 'cover'].map(book.cell)).toEqual(['1,240', 'No', 'Hardcover']);
			expect(['dueAt', 'shelfId', 'state', 'summary'].map(book.cell)).toEqual(['-', '-', '-', '-']);
			expect([book.cell('lending'), book.display('lending')]).toEqual([
				'As long as you like',
				'As long as you like'
			]);
		})
	));

test('several records read by name in the order of the alphabet, and one alone may have a plain name', () =>
	run(
		Effect.gen(function* () {
			const names = '{"1":"Silver pen","2":"golden pen","3":"First page"}';
			const many = yield* show({ awardIds: ['1', '2', '3'] }, { awardIds: names });
			expect(many.cell('awardIds')).toBe('First page, golden pen, Silver pen');
			expect(many.display('awardIds')).toBe('First pagegolden penSilver pen');
			const alone = yield* show({ awardIds: ['7'] }, { awardIds: 'Bronze pen' });
			expect(alone.cell('awardIds')).toBe('Bronze pen');
			expect((yield* show({ awardIds: ['7'] })).cell('awardIds')).toBe('7');
			expect((yield* show({ awardIds: [] })).cell('awardIds')).toBe('-');
		})
	));

test('several choices read in the order of the declaration, and tags in their own', () =>
	run(
		Effect.gen(function* () {
			const book = yield* show({ soldIn: ['fair', 'store'], tags: ['Slow', 'Harbour'] });
			expect(book.cell('soldIn')).toBe('Store, Fair');
			expect(book.display('soldIn')).toBe('Store, Fair');
			expect(book.cell('tags')).toBe('Slow, Harbour');
			expect(book.root.all(HtmlLocator.role('listitem')).map(Locator.textOf)).toEqual([
				'Slow',
				'Harbour'
			]);
			expect(book.cell('genres')).toBe('-');
			expect((yield* show({ soldIn: [] })).cell('soldIn')).toBe('-');
		})
	));

test.each([
	['soldIn', [], ['store'], 'Store added'],
	['soldIn', null, ['fair', 'store'], 'Store and Fair added'],
	['soldIn', ['web', 'store'], ['store'], 'Web shop removed'],
	[
		'soldIn',
		['web'],
		['fair', 'club', 'store'],
		'Store, Fair and Book club added, Web shop removed'
	],
	['tags', ['Slow', 'Harbour'], ['Harbour', 'Slow'], 'Order changed'],
	['title', 'Old', 'New', undefined]
])('a change of %s from %j to %j says "%s"', (id, before, after, told) => {
	expect(fields[id]?.tells(before, after)).toBe(told);
});

test('a length reads with its units, a time without a date, and a decimal with all its places', () =>
	run(
		Effect.gen(function* () {
			const book = yield* show({ reading: 1530, lending: 14, calledAt: '09:30', price: 12.5 });
			const ids = ['reading', 'lending', 'calledAt', 'price'];
			const texts = ['1 d 1 h 30 min', '14 d', '9:30 AM', '12.50'];
			expect(ids.map(book.cell)).toEqual(texts);
			expect(ids.map(book.display)).toEqual(texts);
		})
	));

test.each([
	['Asia/Taipei', 'Taipei time'],
	['America/Argentina/Buenos_Aires', 'Buenos Aires time'],
	['America/Port-au-Prince', 'Port-au-Prince time'],
	['UTC', 'UTC'],
	['Etc/GMT+5', 'GMT-5']
])('the time zone %s reads as %s', (zone, name) => {
	expect(zoneNamed(zone)).toBe(name);
});

const copy = HtmlLocator.role('button', { name: 'Copy ID' });

test('Copy on an id cell fills the clipboard and says so for a moment', () =>
	run(
		Effect.gen(function* () {
			const writeText = vi.fn(() => Promise.resolve());
			vi.stubGlobal('navigator', { clipboard: { writeText } });
			const book = yield* show({ id: 'b-4711' });
			yield* book.click(book.inCell('id', copy));
			expect(writeText.mock.calls).toEqual([['b-4711']]);
			const answer = book.inCell('id', HtmlLocator.role('status'));
			yield* book.expect(answer).toHaveText('Copied');
			yield* book.wait;
			yield* book.expect(answer).toHaveText('');
		})
	));

test('a refused copy says so', () =>
	run(
		Effect.gen(function* () {
			vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error()) } });
			const book = yield* show({ id: 'b-4711' });
			yield* book.click(book.inCell('id', copy));
			yield* book.expect(book.inCell('id', HtmlLocator.role('status'))).toHaveText('Copy failed');
		})
	));
