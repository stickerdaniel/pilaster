import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as TestClock from 'effect/testing/TestClock';
import { Component } from 'effect/ui';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { fieldOf } from '#repo/core/internal';
import { bindField } from './bind.ts';
import { fieldTypes } from './registry.ts';
import { AUTHORS, bookChoices, BookFilter, BookForm, fields } from './testing/books.ts';
import { zoneHere } from './time.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const fill = Effect.fn(function* (
	id: string,
	options: {
		readonly drafts?: Readonly<Record<string, string>>;
		readonly label?: string;
		readonly look?: 'open' | 'readOnly' | 'busy' | 'help' | 'error' | 'bare';
		readonly fails?: () => boolean;
		readonly entries?: ReadonlyArray<{ readonly id: string; readonly label: string }>;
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
		draft: () => play.root.model()?.drafts[id],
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
const shown = (text: string) => Locator.text(text, { exact: false });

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
			expect(form.asked).toEqual(['shelfId', 'shelfId']);
		})
	));

test('a picker with more records asks the source when it opens, and once for each term', () =>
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
			expect(form.asked).toEqual(['authorId', 'authorId']);
			yield* form.wait('1 millis');
			expect(form.asked).toEqual(['authorId', 'authorId', 'authorId hugo f']);
			expect(form.offered()).toEqual([`HF${last}`]);

			yield* form.type(search('author'), 'zzz');
			yield* form.wait('300 millis');
			expect(form.asked).toEqual(['authorId', 'authorId', 'authorId hugo f', 'authorId zzz']);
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

test('a word typed before the first answer stays in sight with the few records that come', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('shelfId', { slow: true });
			const unseen = Locator.inside(Locator.attr('class', 'sr-only'), search('shelf'));
			yield* form.click(trigger('Shelf'));
			yield* form.type(search('shelf'), 'nobody');
			yield* form.wait('2 seconds');
			yield* form.expect(shown('No matches.')).toExist();
			yield* form.expect(unseen).toBeAbsent();
			yield* form.expect(search('shelf')).toHaveValue('nobody');
			yield* form.type(search('shelf'), '');
			expect(form.offered()).toEqual(['North wall', 'Reading room', 'Archive']);
			yield* form.expect(unseen).toExist();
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

test('a source that refuses for good is asked no more until a person opens the picker, and the picker names the right', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('shelfId', { refused: true });
			yield* form.click(trigger('Shelf'));
			yield* form.expect(shown('You do not have the right to see these.')).toExist();
			yield* Effect.repeat(form.wait('2 seconds'), { times: 3 });
			expect(form.asked).toEqual(['shelfId', 'shelfId']);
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
			yield* form.type(input, 'x'.repeat(limit + 1));
			yield* form.expect(shown('1 character too many')).toExist();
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
	['dueAt', '2026-02-30T12:30', undefined],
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

test('a day that no calendar has is no value, and a stored one is shown as it stands', () => {
	const schema = Schema.String.annotate({ admin: { kind: 'date' } });
	const { parse, text } = bindField<string>(fieldTypes, fieldOf('boughtOn', schema));
	expect(['2026-02-30', '2026-02-29', '2026-04-31'].map(parse)).toEqual(Array(3).fill(undefined));
	expect(['2026-02-28', '2028-02-29'].map(parse)).toEqual(['2026-02-28', '2028-02-29']);
	expect(text({ value: '2026-02-30' })).toBe('2026-02-30');
	expect(text({ value: '2026-02-28' })).toBe('Feb 28, 2026');
});

const chip = (name: string) => HtmlLocator.role('button', { name: `Remove ${name}` });
const option = (name: string) => HtmlLocator.role('option', { name });

test('6 values are checkboxes, and the draft keeps the order of the declaration', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('soldIn');
			expect(form.root.all(HtmlLocator.role('checkbox'))).toHaveLength(6);
			expect(form.root.all(HtmlLocator.role('combobox'))).toHaveLength(0);
			yield* form.click(HtmlLocator.role('checkbox', { name: 'Fair' }));
			yield* form.click(HtmlLocator.role('checkbox', { name: 'Store' }));
			expect(form.draft()).toBe('["store","fair"]');
			yield* form.click(HtmlLocator.role('checkbox', { name: 'Store' }));
			yield* form.click(HtmlLocator.role('checkbox', { name: 'Fair' }));
			expect(form.draft()).toBe('');
		})
	));

test('7 values open a combobox, and the chips stand in the order of the declaration', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('genres');
			expect(form.root.all(HtmlLocator.role('checkbox'))).toHaveLength(0);
			yield* form.click(trigger('Genres (optional)'));
			expect(form.offered()).toHaveLength(7);
			yield* form.click(option('Travel'));
			yield* form.click(option('Crime'));
			expect(form.draft()).toBe('["crime","travel"]');
			yield* form.type(trigger('Genres (optional)'), 'po');
			expect(form.offered()).toEqual(['Poetry']);
			yield* form.press('Enter');
			expect(form.draft()).toBe('["crime","poetry","travel"]');
			yield* form.click(chip('Crime'));
			expect(form.draft()).toBe('["poetry","travel"]');
		})
	));

test('Backspace in the empty search removes the last chip', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('genres', { drafts: { genres: '["crime","travel"]' } });
			yield* form.focus(trigger('Genres (optional)'));
			yield* form.press('Backspace');
			expect(form.draft()).toBe('["crime"]');
		})
	));

test('a person who types without marks is offered the choice that has them', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('genres');
			yield* form.click(trigger('Genres (optional)'));
			for (const typed of ['strasse', 'STRASSE', 'Straße', 'grosse s']) {
				yield* form.type(trigger('Genres (optional)'), typed);
				expect(form.offered()).toEqual(['Große Straßen']);
			}
		})
	));

test('a new tag is typed and taken with Enter, and a known one keeps its spelling', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('tags');
			yield* form.click(trigger('Tags (optional)'));
			expect(form.offered()).toEqual(['Harbour', 'Night watch', 'Slow', 'Ärger']);
			yield* form.type(trigger('Tags (optional)'), ' night ');
			expect(form.offered()).toEqual(['nightNew tag', 'Night watch']);
			yield* form.press('Enter');
			yield* form.type(trigger('Tags (optional)'), 'slow');
			expect(form.offered()).toEqual(['Slow']);
			yield* form.press('Enter');
			expect(form.draft()).toBe('["night","Slow"]');
		})
	));

test('a tag typed without its marks stays as it is typed, and the known one stands below it', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('tags');
			yield* form.click(trigger('Tags (optional)'));
			yield* form.type(trigger('Tags (optional)'), 'arger');
			expect(form.offered()).toEqual(['argerNew tag', 'Ärger']);
			expect(form.draft()).toBe('["arger"]');
		})
	));

test('typed text is a tag of the draft before Enter, and stays out when it is erased', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('tags', { drafts: { tags: '["Slow"]' } });
			yield* form.type(trigger('Tags (optional)'), ' harbour ');
			expect(form.draft()).toBe('["Slow","Harbour"]');
			yield* form.type(trigger('Tags (optional)'), 'slow');
			expect(form.draft()).toBe('["Slow"]');
			yield* form.type(trigger('Tags (optional)'), 'a');
			yield* form.type(trigger('Tags (optional)'), '');
			expect(form.draft()).toBe('["Slow"]');
		})
	));

test('a tag that is taken or one too many is shown with its reason and stays out', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('tags', { drafts: { tags: '["Harbour","b","c"]' } });
			yield* form.type(trigger('Tags (optional)'), 'harbour');
			expect(form.offered()).toEqual(['HarbourAlready added']);
			yield* form.click(option('HarbourAlready added'));
			expect(form.draft()).toBe('["Harbour","b","c"]');
			yield* form.type(trigger('Tags (optional)'), 'd');
			yield* form.focus(trigger('Tags (optional)'));
			yield* form.press('Enter');
			yield* form.type(trigger('Tags (optional)'), 'slow');
			expect(form.offered()).toEqual(['SlowAt most 4 tags']);
			yield* form.click(option('SlowAt most 4 tags'));
			expect(form.draft()).toBe('["Harbour","b","c","d"]');
		})
	));

const awards = trigger('Awards (optional)');
const chips = (form: Effect.Success<ReturnType<typeof fill>>) =>
	form.root.all(Locator.attr('data-slot', 'combobox-chip')).map(Locator.textOf);

test('several records are taken with Enter, filtered in the browser, and stand by name', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('awardIds', {
				drafts: { awardIds: '["2"]' },
				label: '{"2":"Golden pen"}'
			});
			expect(chips(form)).toEqual(['Golden pen']);
			yield* form.focus(awards);
			yield* form.type(awards, 'fir');
			expect(form.offered()).toEqual(['First page']);
			yield* form.press('Enter');
			expect(chips(form)).toEqual(['First page', 'Golden pen']);
			expect(form.draft()).toBe('["2","3"]');
			yield* form.click(awards);
			expect(form.offered()).toContain('Silver penAt most 2');
			yield* form.click(option('Silver penAt most 2'));
			yield* form.press('Backspace');
			expect(chips(form)).toEqual(['First page']);
			expect(form.draft()).toBe('["3"]');
			expect(form.asked).toEqual(['awardIds', 'awardIds', 'awardIds']);
		})
	));

test('a record from the search of the source keeps its name beside the first ones', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('editorIds');
			const editors = trigger('Editors (optional)');
			const { id, label } = AUTHORS.at(-1) ?? { id: '', label: '' };
			yield* form.click(editors);
			expect(form.offered()).toHaveLength(20);
			yield* form.type(editors, label);
			yield* form.wait('300 millis');
			expect(form.offered()).toEqual([label]);
			yield* form.press('Enter');
			yield* form.type(editors, 'Ada Ashdown');
			yield* form.wait('300 millis');
			yield* form.press('Enter');
			expect(chips(form)).toEqual(['Ada Ashdown', label]);
			expect(form.draft()).toBe(JSON.stringify(['1', id]));
			expect(form.asked).toEqual([
				'editorIds',
				'editorIds',
				`editorIds ${label}`,
				'editorIds',
				'editorIds Ada Ashdown'
			]);
		})
	));

test.each([
	['muller', '["plain"]'],
	['MÜLLER', '["marked"]']
])('a person who types %s and presses Enter gets the record of this name', (typed, expected) =>
	run(
		Effect.gen(function* () {
			const entries = ['marked Müller', 'plain Muller'].map((each) => {
				const [id = '', label = ''] = each.split(' ');
				return { id, label };
			});
			const form = yield* fill('editorIds', { entries });
			yield* form.click(trigger('Editors (optional)'));
			yield* form.type(trigger('Editors (optional)'), typed);
			yield* form.press('Enter');
			expect(form.draft()).toBe(expected);
		})
	)
);

test('a person whom the source refuses the records reads why, and keeps the chosen ones', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('awardIds', {
				refused: true,
				drafts: { awardIds: '["2"]' },
				label: '{"2":"Golden pen"}'
			});
			yield* form.type(awards, 'x');
			yield* form.expect(shown('You do not have the right to see these.')).toExist();
			expect(chips(form)).toEqual(['Golden pen']);
		})
	));

test('a person whom the source refuses the words still types a tag', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('tags', { refused: true });
			yield* form.click(trigger('Tags (optional)'));
			yield* form.expect(shown('Type a new tag.')).toExist();
			yield* form.type(trigger('Tags (optional)'), 'Quiet');
			yield* form.press('Enter');
			expect(form.draft()).toBe('["Quiet"]');
		})
	));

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

test('a date with a time names its zone at the input, and a locked one names none', () =>
	run(
		Effect.gen(function* () {
			const zone = String(zoneHere());
			const input = Locator.tag('input');
			const open = yield* fill('dueAt');
			const read = open.root.get(Locator.and(Locator.tag('span'), shown(zone)));
			yield* open.expect(input).toHaveAttribute('aria-describedby', String(read.attrs?.['id']));
			const bare = yield* fill('dueAt', { look: 'bare' });
			yield* bare.expect(input).toHaveAttribute('title', zone);
			yield* bare.expect(input).toHaveAttribute('aria-describedby', false);
			const locked = yield* fill('dueAt', { look: 'readOnly' });
			yield* locked.expect(shown(zone)).toBeAbsent();
		})
	));

test.each([
	['cover', 'Cover', 'All covers', 'Paperback', '["paperback"]'],
	['reserved', 'Reserved', 'Reserved: any', 'Reserved: no', '[false]']
])('a filter on %s starts with everything and returns to it', (id, label, all, one, value) =>
	run(
		Effect.gen(function* () {
			const context = yield* Layer.build(TestHost.layer());
			const filter = yield* Effect.provideContext(
				HtmlPlay.make(BookFilter, { id, values: [] }),
				context
			);
			const kept = Locator.tag('output');
			yield* filter.expect(trigger(label)).toHaveText(all);
			yield* filter.click(trigger(label));
			yield* filter.click(HtmlLocator.role('option', { name: one }));
			yield* filter.expect(trigger(label)).toHaveText(one);
			yield* filter.expect(kept).toHaveText(value);
			yield* filter.click(trigger(label));
			yield* filter.click(HtmlLocator.role('option', { name: all }));
			yield* filter.expect(kept).toHaveText('[]');
		})
	)
);
