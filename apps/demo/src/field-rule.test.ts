import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface } from './testing/app.ts';
import { GUEST, refusal, refusals } from './testing/board.ts';
import { openBoard } from './testing/forms.ts';

const alert = HtmlLocator.role('alert');
const note = HtmlLocator.label('Note');
const openNote = HtmlLocator.label('Note (optional)');
const title = HtmlLocator.label('Title (optional)');
const done = HtmlLocator.role('checkbox', { name: 'Done' });

test('an edit opens a field only when the stored and the typed values both do', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openBoard;
		yield* client.CreateTask({ id: 'paint', title: 'Paint', done: false, note: 'White' });
		const stored = yield* client.UpdateTask({ id: 'paint', revision: 1, changes: { done: true } });
		yield* client.TaskDetails({ id: 'paint' }, { atLeast: stored.commits });

		const session = yield* open('/repairs/paint');
		const edit = Effect.andThen(session.click(button('Edit')), session.answered);
		const save = Effect.andThen(session.click(button('Save')), session.answered);
		yield* session.answered;
		yield* edit;
		yield* session.expect(note).toHaveAttribute('readonly', '');
		yield* session.click(done);
		yield* session.expect(note).toHaveAttribute('readonly', '');
		const both = { id: 'paint', revision: 2, changes: { done: false, note: 'Blue' } };
		expect(yield* Effect.flip(client.UpdateTask(both))).toMatchObject({
			_tag: 'FieldClosed',
			field: 'note'
		});
		yield* save;
		yield* edit;
		yield* session.expect(openNote).toHaveAttribute('readonly', false);
		yield* session.click(done);
		yield* session.expect(note).toHaveAttribute('readonly', '');
		yield* session.click(done);
		yield* session.type(openNote, 'Blue');
		yield* save;
		const found = yield* client.TaskDetails({ id: 'paint' });
		expect(found?.record).toMatchObject({ done: false, note: 'Blue' });
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action sends the stored value of a field that its form locks, and takes no other', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openBoard;
		const made = yield* client.CreateTask({
			id: 'paint',
			title: 'Paint',
			done: false,
			note: 'White'
		});
		yield* client.TaskDetails({ id: 'paint' }, { atLeast: made.commits });
		const session = yield* open('/repairs/paint');
		const within = (locator: Parameters<typeof session.type>[0]) =>
			Locator.inside(surface, locator);
		const rework = Effect.andThen(session.click(button('Rework')), session.answered);
		const save = Effect.andThen(session.click(within(button('Save rework'))), session.answered);
		const record = Effect.map(client.TaskDetails({ id: 'paint' }), (found) => found?.record);
		yield* session.answered;
		yield* rework;
		yield* session.type(within(openNote), 'Blue');
		yield* session.expect(within(openNote)).toHaveAttribute('readonly', false);
		yield* session.click(within(done));
		yield* session.expect(within(note)).toHaveAttribute('readonly', '');
		yield* session.click(within(done));
		yield* session.expect(within(openNote)).toHaveAttribute('readonly', false);
		yield* session.type(within(openNote), 'White');
		yield* session.click(within(done));
		yield* session.type(within(title), 'Paint it');
		yield* save;
		yield* session.expect(surface).toBeAbsent();
		expect(yield* record).toMatchObject({ title: 'Paint it', done: true, note: 'White' });

		const other = { id: 'paint', title: 'Paint it', done: false, note: 'Blue' };
		expect(yield* Effect.flip(client.ReworkTask(other))).toMatchObject({
			_tag: 'FieldClosed',
			field: 'note'
		});
		expect(yield* record).toMatchObject({ done: true, note: 'White' });
	}).pipe(Effect.scoped, Effect.runPromise));

const task = { id: 'paint', title: 'Paint', done: false, note: 'White', hours: 10 };

test.each([
	['reads the record again', false],
	['cannot read the record again', true]
])(
	'their value for a reference that the person may not see brings no old name to a page that %s',
	(_, isCut) =>
		Effect.gen(function* () {
			const { client, cutReads, open } = yield* openBoard;
			yield* client.CreatePlace({ id: 'lab', name: 'The lab', secret: false });
			yield* client.CreatePlace({ id: 'attic', name: 'The attic', secret: false });
			yield* client.CreatePlace({ id: 'vault', name: 'The vault', secret: true });
			const { commits: atLeast } = yield* client.CreateTask({ ...task, placeId: 'lab' });
			yield* client.TaskDetails({ id: 'paint' }, { atLeast });
			const session = yield* open('/repairs/paint/edit', GUEST);
			const place = HtmlLocator.role('combobox', { name: 'Place (optional)' });
			yield* session.answered;
			yield* session.expect(place).toHaveText('The lab');
			yield* session.click(place);
			yield* session.click(HtmlLocator.role('option', { name: 'The attic' }));
			yield* client.UpdateTask({ id: 'paint', revision: 1, changes: { placeId: 'vault' } });
			if (isCut) yield* cutReads;
			yield* session.click(button('Save'));
			yield* session.progressed;
			yield* session.click(button('Use vault for place'));
			yield* session.progressed;
			yield* session.expect(place).toHaveText('vault');
		}).pipe(Effect.scoped, Effect.runPromise)
);

test.each([
	['a message beside a record', refusals.stuck, 'It waits for paint.'],
	['a limit under the name of a field', refusals.tooLong, 'At most 500 hours.'],
	['texts under the name of a field', refusals.misspelled, 'Two words are wrong.']
])('a refusal with %s says its reason', (_, rejection, reason) =>
	Effect.gen(function* () {
		refusal.current = rejection;
		const { client, open } = yield* openBoard;
		const made = yield* client.CreateTask({ ...task, placeId: null });
		yield* client.TaskDetails({ id: 'paint' }, { atLeast: made.commits });
		const session = yield* open('/repairs/paint');
		yield* session.answered;
		yield* session.click(button('Finish'));
		yield* session.click(Locator.inside(surface, button('Finish task')));
		yield* session.answered;
		yield* session.expect(alert).toHaveText(`Paint was not updated${reason}`);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test('an id that the schema refuses is named in the form', () =>
	Effect.gen(function* () {
		const { open } = yield* openBoard;
		const session = yield* open('/rooms/new');
		yield* session.answered;
		yield* session.type(HtmlLocator.label('Name (optional)'), 'The attic');
		yield* session.click(button('Create place'));
		yield* session.answered;
		yield* session
			.expect(alert)
			.toHaveText(
				'The place was not savedA place cannot have this ID: Expected a string matching the RegExp ^[a-z]+$.'
			);
	}).pipe(Effect.scoped, Effect.runPromise));

const everyWish = { search: '', filters: {}, sort: { by: 'id', descending: false } } as const;

test('a new record takes the empty value or the default of each field that is closed', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openBoard;
		const session = yield* open('/wishes/new', GUEST);
		yield* session.answered;
		yield* session.type(HtmlLocator.label('Title (optional)'), 'A lamp');
		yield* session.click(button('Create wish'));
		yield* session.answered;
		yield* session.expect(surface).toBeAbsent();
		const { entries } = yield* client.WishPage({ ...everyWish, take: 25, after: null });
		expect(entries.map(({ record }) => record)).toEqual([
			expect.objectContaining({ title: 'A lamp', urgent: false, remark: '', stage: 'open' })
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a rule reads an untouched text of a new record as the server stores it', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openBoard;
		const session = yield* open('/wishes/new');
		const link = HtmlLocator.label('Link (optional)');
		const why = HtmlLocator.label('Why (optional)');
		yield* session.answered;
		yield* session.expect(HtmlLocator.label('Why')).toHaveAttribute('readonly', '');
		const alone = { id: 'lamp', title: 'A lamp', urgent: false, remark: '', why: 'It is dark.' };
		expect(yield* Effect.flip(client.CreateWish(alone))).toMatchObject({
			_tag: 'FieldClosed',
			field: 'why'
		});
		yield* session.type(link, 'lamps.example');
		yield* session.type(why, 'It is dark.');
		yield* session.type(link, '');
		yield* session.expect(HtmlLocator.label('Why')).toHaveAttribute('readonly', '');
		yield* session.type(link, 'lamps.example');
		yield* session.click(button('Create wish'));
		yield* session.answered;
		yield* session.expect(surface).toBeAbsent();
		const { entries } = yield* client.WishPage({ ...everyWish, take: 25, after: null });
		expect(entries.map(({ record }) => record)).toMatchObject([
			{ link: 'lamps.example', why: 'It is dark.' }
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a new record starts with the default of its schema', () =>
	Effect.gen(function* () {
		const { open } = yield* openBoard;
		const session = yield* open('/wishes/new');
		yield* session.answered;
		yield* session.expect(HtmlLocator.role('combobox', { name: 'Stage' })).toHaveText('Open');
	}).pipe(Effect.scoped, Effect.runPromise));

test.each([
	['open', '1', 'Code (optional)'],
	['read-only', GUEST, 'Code']
])('a default that the server makes is in no form with the field %s', (_, person, label) =>
	Effect.gen(function* () {
		const { client, open } = yield* openBoard;
		for (const title of ['A lamp', 'A chair']) {
			const session = yield* open('/wishes/new', person);
			yield* session.answered;
			const code = session.expect(HtmlLocator.label(label));
			yield* person === GUEST ? code.toBeAbsent() : code.toHaveValue('');
			yield* session.type(HtmlLocator.label('Title (optional)'), title);
			yield* session.click(button('Create wish'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
		}
		const { entries } = yield* client.WishPage({ ...everyWish, take: 25, after: null });
		const codes = new Set(entries.map(({ record: { code } }) => code));
		expect(codes.size).toBe(2);
		expect([...codes].map((code) => code?.length)).toEqual([36, 36]);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test('a resource that names the filter for archived records has it once', () =>
	Effect.gen(function* () {
		const { open } = yield* openBoard;
		const session = yield* open('/wishes');
		yield* session.answered;
		const ways = session.root.all(
			Locator.inside(HtmlLocator.role('navigation', { name: 'Wishes' }), HtmlLocator.role('link'))
		);
		expect(ways.map(Locator.textOf)).toEqual(['Active 0', 'Archived 0']);
		yield* session.expect(HtmlLocator.role('combobox', { name: 'Archived' })).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test.each([
	['takes their title', { title: 'Walls', hours: 12 }],
	['saves its own title', { title: 'VIP paint' }]
])('a text that another input locks stays through a refusal, and the person %s', (choice, saved) =>
	Effect.gen(function* () {
		const { client, open } = yield* openBoard;
		const made = yield* client.CreateTask(task);
		yield* client.TaskDetails({ id: 'paint' }, { atLeast: made.commits });
		const session = yield* open('/repairs/paint/edit');
		const hours = HtmlLocator.label('Hours (optional)');
		const save = Effect.andThen(session.click(button('Save')), session.answered);
		const kept = Locator.text('You can no longer change this. It will not be saved.', {
			exact: false
		});
		const theirs = button('Use Walls for title');
		yield* session.answered;
		yield* session.type(hours, '12');
		yield* session.type(title, 'VIP paint');
		yield* session.expect(kept).toExist();
		yield* client.UpdateTask({ id: 'paint', revision: 1, changes: { title: 'Walls' } });
		yield* save;
		yield* save;
		yield* session.expect(theirs).toExist();
		yield* session.expect(kept).toExist();
		if (choice === 'takes their title') {
			yield* session.click(theirs);
			yield* session.expect(kept).toBeAbsent();
			yield* session.expect(hours).toHaveValue('12');
		}
		yield* save;
		yield* session.expect(surface).toBeAbsent();
		const found = yield* client.TaskDetails({ id: 'paint' });
		expect(found?.record).toMatchObject(saved);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test('the old text typed again after somebody else saved is a change of theirs', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openBoard;
		const made = yield* client.CreateTask(task);
		yield* client.TaskDetails({ id: 'paint' }, { atLeast: made.commits });
		const session = yield* open('/repairs/paint/edit');
		const save = Effect.andThen(session.click(button('Save')), session.answered);
		yield* session.answered;
		yield* session.type(title, 'Floor');
		const { commits: atLeast } = yield* client.UpdateTask({
			id: 'paint',
			revision: 1,
			changes: { title: 'Walls' }
		});
		yield* client.TaskDetails({ id: 'paint' }, { atLeast });
		yield* session.setVisible(false);
		yield* session.setVisible(true);
		yield* session.answered;
		yield* session.type(title, 'Paint');
		yield* session.expect(Locator.text('Was Walls')).toExist();
		yield* save;
		yield* session.expect(alert).toHaveText(/changed it to Walls/);
		yield* save;
		yield* session.expect(surface).toBeAbsent();
		const found = yield* client.TaskDetails({ id: 'paint' });
		expect(found?.record.title).toBe('Paint');
	}).pipe(Effect.scoped, Effect.runPromise));
