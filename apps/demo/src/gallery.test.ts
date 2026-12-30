import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { partsChange } from '#repo/core';
import { button, surface } from './testing/app.ts';
import { alert, input, within } from './testing/forms.ts';
import { openHall } from './testing/machines.ts';
import { pdf, placeFor, png } from './testing/uploads.ts';

type Hall = Effect.Success<typeof openHall>;
type Session = Effect.Success<ReturnType<Hall['open']>>;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const pictures = placeFor('Pictures');
const pngs = (count: number, from = 1) =>
	Array.from({ length: count }, (_, at) => png(`${from + at}.png`));
const namesOf = (files: readonly File[]) => files.map(({ name }) => name);

const textsIn = (session: Session, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const eventually = (session: Session, isTrue: () => boolean) =>
	session.until(
		Effect.asVoid(
			Effect.repeat(
				Effect.promise(() => pause(2)),
				{ until: () => isTrue() }
			)
		)
	);
const rowsIn = (session: Session) =>
	textsIn(session, within(Locator.attr('data-slot', 'file-row')))
		.filter((text) => text.includes('.png'))
		.map((text) => /[\w-]+\.png/.exec(text)?.[0]);
const arrive = (session: Session) =>
	eventually(session, () => session.root.all(within(HtmlLocator.role('progressbar'))).length === 0);
const save = (session: Session, name = 'Save') =>
	Effect.andThen(
		session.press(name),
		eventually(session, () => session.root.all(surface).length === 0)
	);
const pick = (session: Session, row: string, item: string) =>
	session
		.press(`Actions for ${row}`)
		.pipe(
			Effect.andThen(session.click(HtmlLocator.role('menuitem', { name: item }))),
			Effect.andThen(session.answered)
		);
const add = (session: Session, files: readonly File[]) =>
	Effect.andThen(session.drop(pictures, { files }), arrive(session));

const only = ({ client }: Hall) =>
	Effect.map(
		client.MachinePage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 25,
			after: null
		}),
		({ entries }) => {
			const [found] = entries;
			if (!found) throw new Error('No machine was made');
			return found.record;
		}
	);
const storedIn = (hall: Hall) =>
	Effect.map(only(hall), ({ pictures }) => pictures?.map(({ file }) => file?.name));

const withPictures = (count: number) =>
	Effect.gen(function* () {
		const hall = yield* openHall;
		const session = yield* hall.open('/machines/new');
		yield* add(session, pngs(count));
		yield* save(session, 'Create machine');
		const { id } = yield* only(hall);
		return { hall, id, edit: hall.open(`/machines/${id}/edit`) };
	});

test('twelve pictures go three at a time and stay in the order of the choice', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			const release = yield* hall.uploads.hold;
			const session = yield* hall.open('/machines/new');
			const files = pngs(12).toReversed();
			yield* session.drop(pictures, { files });
			yield* eventually(session, () => hall.uploads.sent.length === 3);
			yield* session.wait('5 seconds');
			expect(hall.uploads.sent.toSorted()).toEqual(namesOf(files.slice(0, 3)).toSorted());
			expect(rowsIn(session)).toEqual(namesOf(files));
			yield* session.expect(within(Locator.text('12 of 12'))).toExist();
			yield* release;
			yield* save(session, 'Create machine');
			expect(yield* storedIn(hall)).toEqual(namesOf(files));
		})
	));

test('the thirteenth picture is refused with the number, and the twelve go on', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			const session = yield* hall.open('/machines/new');
			yield* add(session, [...pngs(13), pdf('plan.pdf')]);
			expect(textsIn(session, alert)).toEqual([
				'13.png: Only 12 files fit here.',
				'plan.pdf: It is no picture.'
			]);
			yield* add(session, pngs(1, 14));
			expect(textsIn(session, alert)).toEqual(['14.png: Only 12 files fit here.']);
			yield* session.press('Dismiss 14.png');
			expect(textsIn(session, alert)).toEqual([]);
			yield* save(session, 'Create machine');
			expect(yield* storedIn(hall)).toEqual(namesOf(pngs(12)));
		})
	));

test('a file of another kind is refused by name, and the others go on', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			const session = yield* hall.open('/machines/new');
			yield* add(session, [png('1.png'), pdf('plan.pdf'), png('2.png', 5_000_001)]);
			expect(textsIn(session, alert)).toEqual([
				'plan.pdf: It is no picture.',
				'2.png: It has 5,000,001 bytes, the limit is 5,000,000 bytes.'
			]);
			yield* save(session, 'Create machine');
			expect(yield* storedIn(hall)).toEqual(['1.png']);
		})
	));

test('a failed picture keeps the save back until a person tries again or removes it', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(1);
			const session = yield* edit;
			yield* hall.uploads.fail();
			yield* session.drop(pictures, { files: pngs(2, 2) });
			yield* eventually(session, () => textsIn(session, alert).length === 2);
			yield* session.press('Save');
			expect(textsIn(session, alert).join()).toContain('Try this file again, or remove it.');
			expect(yield* storedIn(hall)).toEqual(['1.png']);
			yield* hall.uploads.recover;
			yield* session.press('Try again: 2.png');
			yield* session.press('Remove 3.png');
			yield* arrive(session);
			expect(textsIn(session, alert)).toEqual([]);
			yield* save(session);
			expect(yield* storedIn(hall)).toEqual(['1.png', '2.png']);
		})
	));

test('a canceled picture leaves no trace, and the others keep their places', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(1);
			const session = yield* edit;
			yield* hall.uploads.hold;
			yield* session.drop(pictures, { files: pngs(1, 2) });
			yield* eventually(session, () => hall.uploads.sent.includes('2.png'));
			yield* session.press('Cancel 2.png');
			expect(hall.uploads.cut).toHaveLength(1);
			expect(rowsIn(session)).toEqual(['1.png']);
			yield* session.expect(within(Locator.text('No unsaved changes'))).toExist();
		})
	));

test('a picture arrives in its row while a person moves it', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(2);
			const session = yield* edit;
			const release = yield* hall.uploads.hold;
			yield* session.drop(pictures, { files: pngs(1, 3) });
			yield* eventually(session, () => hall.uploads.sent.includes('3.png'));
			yield* session.press('Move picture 3');
			yield* session.press('Move picture 1');
			expect(rowsIn(session)).toEqual(['3.png', '1.png', '2.png']);
			expect(hall.uploads.cut).toEqual([]);
			yield* release;
			yield* arrive(session);
			yield* save(session);
			expect(yield* storedIn(hall)).toEqual(['3.png', '1.png', '2.png']);
		})
	));

test('a removed picture comes back before the save and is gone after it', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(3);
			const session = yield* edit;
			yield* pick(session, 'picture 2', 'Remove');
			yield* session.expect(within(Locator.text('Removed on save'))).toExist();
			yield* session.press('Undo: 2.png');
			yield* session.expect(within(Locator.text('No unsaved changes'))).toExist();
			yield* pick(session, 'picture 2', 'Remove');
			expect(yield* storedIn(hall)).toEqual(['1.png', '2.png', '3.png']);
			yield* save(session);
			expect(yield* storedIn(hall)).toEqual(['1.png', '3.png']);
		})
	));

test('a removed picture stays out while others fill its place', () =>
	run(
		Effect.gen(function* () {
			const { edit } = yield* withPictures(12);
			const session = yield* edit;
			yield* pick(session, 'picture 1', 'Remove');
			yield* add(session, pngs(1, 13));
			yield* session.expect(within(Locator.text('Removed on save, the list is full'))).toExist();
			yield* session.expect(within(Locator.text('12 of 12'))).toExist();
			yield* session.expect(within(button('Undo: 1.png'))).toHaveAttribute('aria-disabled', 'true');
		})
	));

test('a person chooses the first picture and describes the last one', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(3);
			const session = yield* edit;
			yield* pick(session, 'picture 3', 'Make it first');
			expect(rowsIn(session)).toEqual(['3.png', '1.png', '2.png']);
			yield* pick(session, 'picture 2', 'Move down');
			const last = Locator.inside(placeFor('Picture 3'), HtmlLocator.label('About'));
			yield* session.type(last, 'From above');
			yield* save(session);
			expect((yield* only(hall)).pictures).toMatchObject([
				{ about: '', file: { name: '3.png' } },
				{ about: '', file: { name: '2.png' } },
				{ about: 'From above', file: { name: '1.png' } }
			]);
		})
	));

test('each closed row says how many of its hidden fields are refused', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(3);
			const session = yield* edit;
			for (const number of [2, 3]) {
				yield* session.press(`Details of picture ${number}`);
				yield* session.type(input('Year (optional)'), 'abc');
			}
			yield* session.press('Details of picture 3');
			yield* session.press('Save');
			const [first, second, third] = [1, 2, 3].map((number) =>
				textsIn(
					session,
					Locator.inside(placeFor(`Picture ${number}`), Locator.tag('button'))
				).join()
			);
			expect(first).not.toContain('problem');
			expect(second).toContain('1 problem');
			expect(third).toContain('1 problem');
			expect(yield* storedIn(hall)).toEqual(['1.png', '2.png', '3.png']);
		})
	));

test('two people who add pictures at the same time both keep theirs', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(1);
			const [one, other] = [yield* edit, yield* edit];
			yield* add(one, pngs(2, 2));
			yield* add(other, pngs(2, 4));
			yield* save(one);
			yield* save(other);
			expect((yield* storedIn(hall))?.toSorted()).toEqual(namesOf(pngs(5)));
		})
	));

test('two people who go over the limit together: the second one reads it and loses nothing', () =>
	run(
		Effect.gen(function* () {
			const { hall, edit } = yield* withPictures(10);
			const [one, other] = [yield* edit, yield* edit];
			yield* add(one, pngs(2, 11));
			yield* add(other, pngs(2, 13));
			yield* save(one);
			yield* other.press('Save');
			yield* other.expect(within(Locator.text('This list holds at most 12 entries.'))).toExist();
			expect(rowsIn(other)).toEqual(expect.arrayContaining(['13.png', '14.png']));
			expect(yield* storedIn(hall)).toEqual(namesOf(pngs(12)));
			yield* pick(other, 'picture 1', 'Remove');
			yield* pick(other, 'picture 1', 'Remove');
			yield* save(other);
			expect((yield* storedIn(hall))?.toSorted()).toEqual(namesOf(pngs(12, 3)).toSorted());
		})
	));

const withOldOne = Effect.gen(function* () {
	const { hall, id, edit } = yield* withPictures(1);
	const { pictures: before = [], revision = 1 } = yield* only(hall);
	yield* hall.client.UpdateMachine({
		id,
		revision,
		changes: {
			pictures: partsChange(before, [
				...before,
				{ id: 'old', about: 'The old one', year: null, file: null }
			])
		}
	});
	return { hall, id, edit };
});

const ENDINGS = {
	Cancel: ({ uploads }: Hall) => uploads.hold,
	Remove: ({ uploads }: Hall) => Effect.as(uploads.fail(), uploads.recover)
};

test.each(['Cancel', 'Remove'] as const)(
	'"%s" takes the first picture off a part from before and leaves the part',
	(ending) =>
		run(
			Effect.gen(function* () {
				const { hall, edit } = yield* withOldOne;
				const session = yield* edit;
				yield* session.expect(within(Locator.text('No picture'))).toExist();
				const goOn = yield* ENDINGS[ending](hall);
				yield* session.press('Actions for picture 2');
				yield* session.click(HtmlLocator.role('menuitem', { name: 'Choose a picture' }));
				yield* session.choose([png('new.png')]);
				yield* eventually(
					session,
					() => session.root.all(within(button(`${ending} new.png`))).length > 0
				);
				yield* session.press(`${ending} new.png`);
				yield* session.expect(within(Locator.text('No picture'))).toExist();
				yield* session.expect(within(Locator.text('No unsaved changes'))).toExist();
				yield* goOn;
				yield* add(session, pngs(1, 3));
				yield* save(session);
				expect((yield* only(hall)).pictures).toMatchObject([
					{ file: { name: '1.png' } },
					{ about: 'The old one', file: null },
					{ file: { name: '3.png' } }
				]);
			})
		)
);

const PICKERS = {
	'the button of the gallery': (session: Session) =>
		session.click(within(HtmlLocator.role('button', { name: /pictures$/ }))),
	'"Replace" of a row': (session: Session) =>
		Effect.andThen(
			session.press('Actions for picture 1'),
			session.click(HtmlLocator.role('menuitem', { name: 'Replace' }))
		)
};

test.each(['the button of the gallery', '"Replace" of a row'] as const)(
	'a form that saves takes no picture from %s',
	(way) =>
		run(
			Effect.gen(function* () {
				const { hall, edit } = yield* withPictures(1);
				const session = yield* edit;
				yield* session.type(input('Name (optional)'), 'Press');
				yield* PICKERS[way](session);
				const { caught, release } = yield* session.delayNext('UpdateMachine');
				yield* session.press('Save');
				yield* caught;
				yield* session.choose([png('late.png')]);
				yield* session.drop(pictures, { files: [png('later.png')] });
				expect(rowsIn(session)).toEqual(['1.png']);
				yield* release;
				yield* eventually(session, () => session.root.all(surface).length === 0);
				expect(hall.uploads.sent).toEqual(['1.png']);
				expect(yield* only(hall)).toMatchObject({
					name: 'Press',
					pictures: [{ file: { name: '1.png' } }]
				});
			})
		)
);

test('a picture goes by the name of its file, and by its number without one', () =>
	run(
		Effect.gen(function* () {
			const { hall, id, edit } = yield* withOldOne;
			const session = yield* edit;
			const said = () => textsIn(session, within(HtmlLocator.role('status')));
			yield* pick(session, 'picture 2', 'Make it first');
			expect(said()).toContain('Picture 1 is now number 1 of 2.');
			yield* pick(session, 'picture 2', 'Remove');
			expect(said()).toContain('1.png removed.');
			yield* save(session);
			const page = yield* hall.open(`/machines/${id}`);
			const told = textsIn(
				page,
				Locator.inside(HtmlLocator.role('list'), HtmlLocator.role('listitem'))
			).join();
			expect(told).toContain('Picture 1.png removed');
			expect(told).toContain('Picture added');
		})
	));

test('a person who may only read the pictures has no place for files', () =>
	run(
		Effect.gen(function* () {
			const { hall, id } = yield* withPictures(2);
			yield* hall.takeRole('caretaker');
			const session = yield* hall.open(`/machines/${id}/edit`);
			yield* session.expect(within(Locator.text('1.png'))).toExist();
			yield* session.expect(within(pictures)).toBeAbsent();
			yield* session.expect(within(button('Actions for picture 1'))).toBeAbsent();
		})
	));
