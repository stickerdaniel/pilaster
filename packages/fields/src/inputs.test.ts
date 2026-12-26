import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import * as TestClock from 'effect/testing/TestClock';
import { Component } from 'effect/ui';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { AUTHORS, bookChoices, BookFilter, BookForm, fields } from './testing/books.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const fill = Effect.fn(function* (
	id: string,
	options: {
		readonly drafts?: Readonly<Record<string, string>>;
		readonly label?: string;
		readonly look?: 'open' | 'readOnly' | 'busy' | 'help' | 'error';
		readonly fails?: () => boolean;
		readonly slow?: boolean;
		readonly refused?: boolean;
	} = {}
) {
	const asked: string[] = [];
	const context = yield* Layer.build(Layer.provideMerge(TestHost.layer(), TestClock.layer()));
	const { drafts = {}, label, look = 'open', ...source } = options;
	const play = yield* Effect.provideContext(
		HtmlPlay.make(BookForm.pipe(Component.provide(bookChoices({ asked, ...source }))), {
			ids: [id],
			drafts: { [id]: '', ...drafts },
			labels: label === undefined ? {} : { [id]: label },
			look
		}),
		context
	);
	return {
		...play,
		asked,
		offered: () => play.root.all(HtmlLocator.role('option')).map(Locator.textOf),
		wait: (duration: '299 millis' | '300 millis' | '1 millis' | '1 second' | '2 seconds') =>
			Effect.andThen(
				Effect.provideContext(TestClock.adjust(duration), context),
				Effect.provideContext(TestHost.settle, context)
			)
	};
});

const trigger = (name: string) => HtmlLocator.role('combobox', { name });
const search = (name: string) => HtmlLocator.label(`Search ${name}`);
const shown = (text: string) => Locator.text(text);

test('a picker whose first answer holds every record filters in the browser', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('shelfId');
			yield* form.click(trigger('Shelf'));
			expect(form.offered()).toEqual(['North wall', 'Reading room', 'Archive']);
			yield* form.type(search('shelf'), 'ro');
			expect(form.offered()).toEqual(['Reading room']);
			yield* form.wait('1 second');
			yield* form.click(HtmlLocator.role('option', { name: 'Reading room' }));
			yield* form.expect(trigger('Shelf')).toHaveText('Reading room');
			expect(form.asked).toEqual(['shelfId']);
		})
	));

test('a picker with more records asks the source once for each term', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('authorId');
			const last = AUTHORS.at(-1)?.label ?? '';
			yield* form.click(trigger('Author'));
			expect(form.offered()).toHaveLength(20);
			expect(form.offered()).not.toContain(`HF${last}`);
			yield* form.type(search('author'), 'hug');
			yield* form.wait('299 millis');
			yield* form.type(search('author'), 'hugo f');
			yield* form.wait('299 millis');
			expect(form.asked).toEqual(['authorId']);
			yield* form.wait('1 millis');
			expect(form.asked).toEqual(['authorId', 'authorId hugo f']);
			expect(form.offered()).toEqual([`HF${last}`]);

			yield* form.type(search('author'), 'zzz');
			yield* form.wait('300 millis');
			expect(form.asked).toEqual(['authorId', 'authorId hugo f', 'authorId zzz']);
			yield* form.expect(shown('No matches.')).toExist();

			yield* form.type(search('author'), 'hugo f');
			yield* form.wait('300 millis');
			yield* form.click(HtmlLocator.role('option', { name: last }));
			yield* form.expect(trigger('Author')).toHaveText(`HF${last}`);
		})
	));

test('until the source answers a term, only records that match it can be picked', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('authorId', { slow: true });
			yield* form.wait('1 second');
			yield* form.click(trigger('Author'));
			yield* form.type(search('author'), 'ada');
			expect(form.offered().every((name) => name.includes('Ada'))).toBe(true);
			yield* form.type(search('author'), 'fairfax');
			yield* form.wait('300 millis');
			expect(form.offered()).toEqual([]);
			yield* form.expect(shown('Loading...')).toExist();
			yield* form.wait('1 second');
			expect(form.offered()).toHaveLength(8);
		})
	));

test('a source that fails is asked again, and the picker says so meanwhile', () =>
	run(
		Effect.gen(function* () {
			let fails = true;
			const form = yield* fill('shelfId', { fails: () => fails });
			yield* form.click(trigger('Shelf'));
			yield* form.expect(shown('Failed to load. Trying again.')).toExist();
			fails = false;
			yield* form.wait('2 seconds');
			expect(form.offered()).toHaveLength(3);
		})
	));

test('a source that refuses for good is asked once, and the picker names the right', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('shelfId', { refused: true });
			yield* form.click(trigger('Shelf'));
			yield* form.expect(shown('You do not have the right to see these.')).toExist();
			yield* Effect.repeat(form.wait('2 seconds'), { times: 3 });
			expect(form.asked).toEqual(['shelfId']);
		})
	));

test('a chosen record outside the first answer keeps its name', () =>
	run(
		Effect.gen(function* () {
			const { id = '', label = '' } = AUTHORS.at(-1) ?? {};
			const form = yield* fill('authorId', { drafts: { authorId: id }, label });
			yield* form.expect(trigger('Author')).toHaveText(`HF${label}`);
		})
	));

test('choices that follow a field wait for it, and an optional one can be emptied', () =>
	run(
		Effect.gen(function* () {
			const waiting = yield* fill('seriesId', { drafts: { authorId: '' } });
			yield* waiting.expect(trigger('Series (optional)')).toHaveText('Choose an author first');
			yield* waiting.expect(trigger('Series (optional)')).toBeDisabled();
			expect(waiting.asked).toEqual([]);

			const form = yield* fill('seriesId', { drafts: { authorId: '3', seriesId: 'Long roads' } });
			yield* form.expect(trigger('Series (optional)')).toHaveText('Long roads');
			yield* form.click(trigger('Series (optional)'));
			expect(form.offered()).toEqual(['None', 'Tide tables', 'Long roads']);
			yield* form.click(HtmlLocator.role('option', { name: 'None' }));
			yield* form.expect(trigger('Series (optional)')).toHaveText('Choose a series');
		})
	));

test.each([
	['title', 'Title (optional)', 40],
	['summary', 'Summary (optional)', 200]
])('%s says how many letters are left', (id, label, limit) =>
	run(
		Effect.gen(function* () {
			const form = yield* fill(id);
			const input = HtmlLocator.label(label);
			yield* form.expect(shown(`${limit} characters left`)).toExist();
			yield* form.type(input, 'x'.repeat(limit - 1));
			yield* form.expect(shown('1 character left')).toExist();
			yield* form.type(input, 'x'.repeat(limit));
			yield* form.expect(shown('0 characters left')).toExist();
			yield* form.expect(input).toHaveAttribute('maxlength', String(limit));
		})
	)
);

test.each([
	['title', 0],
	['summary', 0],
	['review', 1]
])('%s has %i bars with format buttons, one only where the schema names the kind', (id, bars) =>
	run(
		Effect.gen(function* () {
			const form = yield* fill(id);
			expect(form.root.all(HtmlLocator.role('toolbar', { name: 'Format' }))).toHaveLength(bars);
		})
	)
);

test.each([
	['title', 'Tide', 'Tide'],
	['summary', 'Two lines\nof text', 'Two lines\nof text'],
	['review', ' # Two\n\n  lines  ', ' # Two\n\n  lines  '],
	['pages', '1240', 1240],
	['pages', '', undefined],
	['price', '12.5', 12.5],
	['price', '1.005', 1.005],
	['price', '12345678901234567890', undefined],
	['price', '0.1000000000000000055', undefined],
	['calledAt', '09:30', '09:30'],
	['calledAt', '24:00', undefined],
	['calledAt', '', undefined],
	['reserved', 'true', true],
	['reserved', '', undefined],
	['cover', 'paperback', 'paperback'],
	['cover', '', undefined],
	['dueAt', '2027-01-04T12:30', new Date('2027-01-04T12:30').getTime()],
	['dueAt', '', undefined],
	['authorId', '7', '7']
])('%s reads the draft "%s"', (id, draft, value) => {
	const field = fields[id];
	expect(field?.parse(draft)).toEqual(value);
	if (value !== undefined && draft !== '') expect(field?.draft(value)).toBe(draft);
});

test.each([
	['reading', '90', 90, '1 h 30 min'],
	['reading', '1:30', 90, '1 h 30 min'],
	['reading', '1h 30m', 90, '1 h 30 min'],
	['reading', '1h30', 90, '1 h 30 min'],
	['reading', '1.5 hours', 90, '1 h 30 min'],
	['reading', ' 1 D 2 H ', 1560, '1 d 2 h'],
	['reading', '-15', -15, '-15 min'],
	['reading', '\u22121:00', -60, '-1 h'],
	['reading', '-0', 0, '0 min'],
	['lending', '3', 3, '3 d'],
	['lending', '48h', 2, '2 d']
] as const)('%s understands "%s" as %d and writes it as %s', (id, draft, value, text) => {
	const field = fields[id];
	expect(field?.parse(draft)).toBe(value);
	expect(field?.draft(value)).toBe(text);
	expect(field?.parse(text)).toBe(value);
});

test.each([
	['reading', '90 s'],
	['reading', '1:75'],
	['reading', '30m 1h 2h'],
	['reading', 'soon'],
	['reading', ''],
	['lending', '1 h']
])('%s does not understand "%s"', (id, draft) => {
	expect(fields[id]?.parse(draft)).toBeUndefined();
});

test('a length says what it understood while the text reads differently', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('reading');
			const input = HtmlLocator.label('Reading (optional)');
			for (const [typed, note] of [
				['1:30', '= 1 h 30 min'],
				['95', '= 1 h 35 min']
			] as const) {
				yield* form.type(input, typed);
				yield* form.expect(shown(note)).toExist();
			}
			for (const typed of ['1 h 30 min', 'soon', '']) {
				yield* form.type(input, typed);
				yield* form.expect(shown('= ')).toBeAbsent();
			}
		})
	));

test.each([
	['title', 'Tide tables', 'Tide tables'],
	['reading', '90', '1 h 30 min'],
	['calledAt', '17:05', '5:05 PM'],
	['pages', '1240', '1240'],
	['cover', 'paperback', 'Paperback'],
	['dueAt', '2027-01-04T12:30', 'Mon, Jan 4, 2027, 12:30 PM'],
	['authorId', '1', 'Ada Ashdown']
])('a read-only %s shows its value as text and takes no input', (id, draft, text) =>
	run(
		Effect.gen(function* () {
			const form = yield* fill(id, {
				drafts: { [id]: draft },
				look: 'readOnly',
				label: 'Ada Ashdown'
			});
			const input = HtmlLocator.label(fields[id]?.title ?? '');
			yield* form.expect(input).toHaveValue(text);
			yield* form.expect(input).toHaveAttribute('readonly', '');
			expect(form.asked).toEqual([]);
		})
	)
);

test('an error stands at its input and names it for a screen reader', () =>
	run(
		Effect.gen(function* () {
			for (const id of Object.keys(fields).filter((id) => id !== 'changedAt')) {
				const form = yield* fill(id, { drafts: { authorId: '1' }, look: 'error' });
				yield* form.expect(HtmlLocator.role('alert')).toHaveText(/^Check the /);
				yield* form.expect(Locator.attr('aria-invalid', 'true')).toExist();
			}
		})
	));

test('a help text stands below its input, and a screen reader reads it with the input', () =>
	run(
		Effect.gen(function* () {
			for (const id of Object.keys(fields).filter((id) => id !== 'changedAt')) {
				const form = yield* fill(id, { drafts: { authorId: '1' }, look: 'help' });
				const note = form.root.get(shown('About the '));
				const read = new RegExp(`(^| )${note.attrs?.['id']}( |$)`);
				const input = Locator.attr('aria-describedby', read);
				yield* form.expect(input).toExist();
				const order = form.root.all(Locator.attr('id')).map(({ attrs }) => attrs?.['id']);
				expect(order.indexOf(note.attrs?.['id'])).toBeGreaterThan(
					order.indexOf(form.root.get(input).attrs?.['id'])
				);
			}
		})
	));

test.each([
	['cover', 'Cover', 'All covers', 'Paperback', '"paperback"'],
	['reserved', 'Reserved', 'Reserved: any', 'Reserved: no', 'false']
])('a filter on %s starts with everything and returns to it', (id, label, all, one, value) =>
	run(
		Effect.gen(function* () {
			const context = yield* Layer.build(TestHost.layer());
			const filter = yield* Effect.provideContext(HtmlPlay.make(BookFilter, { id }), context);
			const kept = Locator.tag('output');
			yield* filter.expect(trigger(label)).toHaveText(all);
			yield* filter.click(trigger(label));
			yield* filter.click(HtmlLocator.role('option', { name: one }));
			yield* filter.expect(trigger(label)).toHaveText(one);
			yield* filter.expect(kept).toHaveText(value);
			yield* filter.click(trigger(label));
			yield* filter.click(HtmlLocator.role('option', { name: all }));
			yield* filter.expect(kept).toHaveText('everything');
		})
	)
);
