import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface, visit } from './testing/app.ts';
import { openCampus } from './testing/campus.ts';
import { alert, input, picker, within } from './testing/forms.ts';
import { PEOPLE } from './testing/stall.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const option = (name: string) => HtmlLocator.role('option', { name });
const toast = Locator.and(
	Locator.attr('data-slot', 'toast'),
	Locator.not(Locator.attr('data-ending-style'))
);

const TRAINEE = PEOPLE.trainee.id;
const NAME = input('Name (optional)');

const start = (url: string, person: string = PEOPLE.office.id) =>
	Effect.gen(function* () {
		const campus = yield* openCampus;
		const open = Effect.fn(function* (url: string) {
			const session = yield* visit('', { url, views: campus.views, person, measured: true });
			yield* session.answered;
			return session;
		});
		const session = yield* open(url);
		const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
		const offered = () => session.root.all(HtmlLocator.role('option')).map(Locator.textOf);
		const pick = (field: string, choice: string) =>
			Effect.andThen(press(picker(field)), press(option(choice)));
		const stored = Effect.map(campus.found, (details) => details?.record);
		return { ...campus, ...session, open, press, pick, offered, stored };
	});
type Page = Effect.Success<ReturnType<typeof start>>;

test('a form offers the open rooms of the chosen building, and another building offers its own', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit');
			yield* page.press(picker('Room (optional)'));
			expect(page.offered()).toEqual(['None', 'Aula', 'Lab', 'New room']);
			yield* page.press(option('Aula'));
			yield* page.pick('Building', 'South');
			yield* page.expect(picker('Room (optional)')).toHaveText('Studio');
			yield* page.press(within(button('Save')));
			expect(yield* page.stored).toMatchObject({ buildingId: 'south', roomId: 'studio' });
		})
	));

const alike = (count: number) =>
	Array.from({ length: count }, (_, at) => [`Hall ${100 + at}`, 100] as const);
const HALLS = [
	['Large', 500],
	['Middle', 200],
	['Small', 50]
] as const;

const talkWith = (halls: ReadonlyArray<readonly [string, number]>, side = false) =>
	Effect.gen(function* () {
		const page = yield* start('/talks');
		const [last = ''] = halls.at(-1) ?? [];
		yield* page.talkIn(last, halls, side ? last : null);
		const talk = yield* page.open('/talks/talk/edit');
		const hall = talk.expect(picker('Hall (optional)'));
		const type = (people: string) =>
			Effect.andThen(talk.type(HtmlLocator.label('People'), people), talk.answered);
		const save = Effect.andThen(talk.click(within(button('Save'))), talk.answered);
		const kept = Effect.map(page.client.TalkDetails({ id: 'talk' }), (found) => found?.record);
		const pick = Effect.fn(function* (field: string, choice: string) {
			yield* talk.click(picker(field));
			yield* talk.answered;
			yield* talk.click(option(choice));
			yield* talk.answered;
		});
		return { last, hall, side: talk.expect(picker('Side (optional)')), type, pick, save, kept };
	});

test('a hall that still fits stays among more halls than the form reads at once', () =>
	run(
		Effect.gen(function* () {
			const { last, hall, type, save, kept } = yield* talkWith(alike(60));
			yield* type('12');
			yield* hall.toHaveText(last);
			yield* save;
			expect(yield* kept).toMatchObject({ people: 12, hallId: last });
		})
	));

test('a hall stays while its number is empty, leaves at one that is too large, and comes back', () =>
	run(
		Effect.gen(function* () {
			const { last, hall, type, save, kept } = yield* talkWith(alike(3));
			yield* type('');
			yield* hall.toHaveText(last);
			yield* type('12');
			yield* hall.toHaveText(last);
			yield* type('200');
			yield* hall.toHaveText('Choose a hall');
			yield* type('10');
			yield* hall.toHaveText(last);
			yield* type('200');
			yield* save;
			expect(yield* kept).toMatchObject({ people: 200, hallId: null });
		})
	));

test('a typing slip brings the hall and the side hall back that the person chose', () =>
	run(
		Effect.gen(function* () {
			const { hall, side, type, save, kept } = yield* talkWith(HALLS, true);
			yield* type('455');
			yield* hall.toHaveText('Large');
			yield* side.toHaveText('Large');
			yield* type('45');
			yield* hall.toHaveText('Small');
			yield* side.toHaveText('Small');
			yield* save;
			expect(yield* kept).toMatchObject({ people: 45, hallId: 'Small', sideId: 'Small' });
		})
	));

test('a hall that a person picks after another one fell stays', () =>
	run(
		Effect.gen(function* () {
			const { hall, type, pick } = yield* talkWith(HALLS);
			yield* type('100');
			yield* hall.toHaveText('Choose a hall');
			yield* pick('Hall (optional)', 'Middle');
			yield* type('45');
			yield* hall.toHaveText('Middle');
		})
	));

test('a side hall leaves with the hall that a person takes away, and comes back with it', () =>
	run(
		Effect.gen(function* () {
			const { side, pick, save, kept } = yield* talkWith(HALLS, true);
			yield* pick('Hall (optional)', 'None');
			yield* side.toHaveText('Choose a hall first');
			yield* pick('Hall (optional)', 'Small');
			yield* side.toHaveText('Small');
			yield* pick('Hall (optional)', 'Large');
			yield* side.toHaveText('Large');
			yield* pick('Hall (optional)', 'None');
			yield* side.toHaveText('Choose a hall first');
			yield* save;
			expect(yield* kept).toMatchObject({ people: 10, hallId: null, sideId: null });
		})
	));

test('a side hall leaves with a hall that is too small', () =>
	run(
		Effect.gen(function* () {
			const { hall, side, type, save, kept } = yield* talkWith(HALLS, true);
			yield* type('1000');
			yield* hall.toHaveText('Choose a hall');
			yield* side.toHaveText('Choose a hall first');
			yield* save;
			expect(yield* kept).toMatchObject({ people: 1000, hallId: null, sideId: null });
		})
	));

test('a room that a person emptied stays empty', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit');
			yield* page.pick('Building', 'South');
			yield* page.pick('Room (optional)', 'None');
			yield* page.pick('Building', 'North');
			yield* page.expect(picker('Room (optional)')).toHaveText('Choose a room');
		})
	));

test('the filter offers the closed rooms too', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses');
			yield* page.press(button('All rooms'));
			expect(page.offered().join(' ')).toMatch(/Attic.*Aula.*Cellar.*Lab.*Studio/s);
		})
	));

test('a room that closed while the form was open is refused at its field', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit');
			yield* page.pick('Room (optional)', 'Aula');
			yield* page.close('aula');
			yield* page.press(within(button('Save')));
			yield* page
				.expect(alert)
				.toHaveText('Aula does not fit the building. Choose a room of this building.');
			yield* page.expect(picker('Room (optional)')).toHaveAttribute('aria-invalid', 'true');
			expect(yield* page.stored).toMatchObject({ roomId: 'lab' });
		})
	));

const twoLessons = Effect.gen(function* () {
	const page = yield* start('/lessons');
	yield* page.client.CreateHall({ id: 'aula', name: 'Aula', seats: 50 });
	yield* page.lessonIn('First', 'aula', 9);
	yield* page.lessonIn('Second', null, 11);
	const form = yield* page.open('/lessons/Second/edit');
	const press = (at: Locator.Locator) => Effect.andThen(form.click(at), form.answered);
	return { ...form, press, lessonIn: page.lessonIn };
});

test('an empty choice says why nothing fits once the project gives the reason', () =>
	run(
		Effect.gen(function* () {
			const form = yield* twoLessons;
			yield* form.type(input('From'), '9');
			yield* form.type(input('To'), '10');
			yield* form.answered;
			yield* form.press(picker('Hall (optional)'));
			yield* form.expect(Locator.text('No matches. A hall has one lesson at a time.')).toExist();
			yield* form.press(picker('Side (optional)'));
			yield* form.expect(Locator.text('No matches.')).toExist();
		})
	));

for (const { which, field, text } of [
	{
		which: 'the sentence of the project',
		field: 'Hall (optional)',
		text: 'Aula does not fit. A hall has one lesson at a time. Choose another one.'
	},
	{
		which: 'the names of both fields',
		field: 'Side (optional)',
		text: 'Aula does not fit From and To. Choose another one.'
	}
])
	test(`a hall that somebody took while the form was open is refused with ${which}`, () =>
		run(
			Effect.gen(function* () {
				const form = yield* twoLessons;
				yield* form.press(picker(field));
				yield* form.press(option('Aula'));
				yield* form.lessonIn('Third', 'aula', 11);
				yield* form.press(within(button('Save')));
				yield* form.expect(alert).toHaveText(text);
			})
		));

const signInAgain = (page: Page, meanwhile: Effect.Effect<unknown, unknown>) =>
	Effect.gen(function* () {
		const signIn = HtmlLocator.role('alertdialog', { name: 'Your session has ended' });
		yield* page.endSessions(TRAINEE);
		yield* page.setVisible(false);
		yield* page.setVisible(true);
		yield* page.progressed;
		yield* page.expect(signIn).toExist();
		yield* meanwhile;
		yield* page.press(Locator.inside(signIn, HtmlLocator.role('button')));
		yield* page.expect(signIn).toBeAbsent();
	});

test('a draft waits for a new sign-in, and its room that closed meanwhile is refused at its field', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit', TRAINEE);
			yield* page.type(NAME, 'Logic and sets');
			yield* page.pick('Room (optional)', 'Aula');
			yield* signInAgain(page, page.close('aula'));
			yield* page.expect(NAME).toHaveValue('Logic and sets');
			yield* page.expect(picker('Room (optional)')).toHaveText('Aula');
			yield* page.press(within(button('Save')));
			yield* page
				.expect(alert)
				.toHaveText('Aula does not fit the building. Choose a room of this building.');
			expect(yield* page.stored).toMatchObject({ name: 'Logic', roomId: 'lab' });
			yield* page.pick('Room (optional)', 'None');
			yield* page.press(within(button('Save')));
			expect(yield* page.stored).toMatchObject({ name: 'Logic and sets', roomId: null });
		})
	));

for (const { which, closes, room, stored } of [
	{ which: 'comes back with its building', closes: 'studio', room: 'Aula', stored: 'aula' },
	{ which: 'stays away once it is closed', closes: 'aula', room: 'Lab', stored: 'lab' }
])
	test(`a room that left a draft before a new sign-in ${which}`, () =>
		run(
			Effect.gen(function* () {
				const page = yield* start('/courses/logic/edit', TRAINEE);
				yield* page.type(NAME, 'Logic and sets');
				yield* page.pick('Room (optional)', 'Aula');
				yield* page.pick('Building', 'South');
				yield* page.expect(picker('Room (optional)')).toHaveText('Studio');
				yield* signInAgain(page, page.close(closes));
				yield* page.expect(picker('Room (optional)')).toHaveText('Studio');
				yield* page.pick('Building', 'North');
				yield* page.expect(picker('Room (optional)')).toHaveText(room);
				yield* page.press(within(button('Save')));
				expect(yield* page.stored).toMatchObject({
					name: 'Logic and sets',
					buildingId: 'north',
					roomId: stored
				});
			})
		));

test('an own action offers what fits the stored building', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic');
			yield* page.press(button('Seat'));
			yield* page.press(picker('Room'));
			expect(page.offered()).toEqual(['Aula', 'Lab', 'New room']);
		})
	));

test('"Undo" asks for the room again, and a room that closed meanwhile stays out', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit');
			yield* page.pick('Room (optional)', 'Aula');
			yield* page.press(within(button('Save')));
			yield* page.expect(toast).toHaveText(/^Logic saved/);
			yield* page.close('lab');
			yield* page.press(Locator.inside(toast, button('Undo')));
			yield* page.expect(toast).toHaveText(/^Room stays Aula.*Lab can no longer be chosen\./s);
			expect(yield* page.stored).toMatchObject({ roomId: 'aula' });
		})
	));

test('"Go back" brings a building back with its room, and tells which room no longer fits', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic');
			yield* page.edit({ buildingId: 'south', roomId: 'studio' }, 1);
			yield* page.close('lab');
			const again = yield* page.open('/courses/logic');
			yield* again.click(HtmlLocator.role('button', { name: /^Go back to this/ }));
			yield* again.answered;
			yield* again.click(within(HtmlLocator.role('button', { name: /^Bring back/ })));
			yield* again.answered;
			yield* again.expect(surface).toHaveText(/Lab does not fit the building\./);
			expect(yield* page.stored).toMatchObject({ buildingId: 'south', roomId: 'studio' });
		})
	));

test('a copy leaves a closed room out', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses');
			yield* page.close('lab');
			const copy = yield* page.open('/courses/new?copy-of=logic');
			yield* copy.expect(picker('Building')).toHaveText('North');
			yield* copy.expect(picker('Room (optional)')).toHaveText('Choose a room');
		})
	));

test('a missing room is created in the chosen building, open, and fits', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit');
			yield* page.press(picker('Room (optional)'));
			yield* page.press(option('New room'));
			const form = HtmlLocator.role('dialog', { name: 'New room' });
			const inForm = (at: Parameters<typeof Locator.inside>[1]) => Locator.inside(form, at);
			yield* page
				.expect(inForm(HtmlLocator.role('combobox', { name: 'Building' })))
				.toHaveText('North');
			yield* page
				.expect(inForm(HtmlLocator.role('combobox', { name: 'State' })))
				.toHaveText('Open');
			yield* page.type(inForm(HtmlLocator.label('Name (optional)')), 'Gym');
			yield* page.press(inForm(button('Create room')));
			yield* page.expect(form).toBeAbsent();
			yield* page.expect(picker('Room (optional)')).toHaveText('Gym');
		})
	));

test('a room created after another one fell is the choice of the person', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit');
			const room = page.expect(picker('Room (optional)'));
			yield* page.pick('Building', 'South');
			yield* room.toHaveText('Studio');
			yield* page.press(picker('Room (optional)'));
			yield* page.press(option('New room'));
			const form = HtmlLocator.role('dialog', { name: 'New room' });
			yield* page.type(Locator.inside(form, HtmlLocator.label('Name (optional)')), 'Gym');
			yield* page.press(Locator.inside(form, button('Create room')));
			yield* room.toHaveText('Gym');
			yield* page.pick('Building', 'North');
			yield* room.toHaveText('Choose a room');
			yield* page.pick('Building', 'South');
			yield* room.toHaveText('Gym');
		})
	));

test('a course started from its room keeps the room until its building is another one', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/new?roomId=lab');
			const room = page.expect(picker('Room (optional)'));
			yield* room.toHaveText('Lab');
			yield* page.pick('Building', 'North');
			yield* room.toHaveText('Lab');
			yield* page.pick('Building', 'South');
			yield* room.toHaveText('Choose a room');
			yield* page.pick('Building', 'North');
			yield* room.toHaveText('Lab');
		})
	));

test('a room in a part follows the building of its part', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses/logic/edit');
			yield* page.press(within(HtmlLocator.role('button', { name: /^Add/ })));
			const line = Locator.inside(surface, HtmlLocator.role('group', { name: /^Exam/ }));
			const at = (name: string) => Locator.inside(line, HtmlLocator.role('combobox', { name }));
			yield* page.press(at('Building'));
			yield* page.press(option('South'));
			yield* page.press(at('Room (optional)'));
			expect(page.offered()).toEqual(['Studio', 'New room']);
			yield* page.press(option('Studio'));
			yield* page.press(at('Building'));
			yield* page.press(option('North'));
			yield* page.expect(at('Room (optional)')).toHaveText('Studio');
			yield* page.type(Locator.inside(line, HtmlLocator.label('Name (optional)')), 'Oral');
			yield* page.press(within(button('Save')));
			yield* page.expect(surface).toHaveText(/Studio does not fit the building\./);
		})
	));

test('a part offers the room that its own record has, and leaves out the room of another one', () =>
	run(
		Effect.gen(function* () {
			const page = yield* start('/courses');
			const { client } = page;
			const poetry = { id: 'poetry', name: 'Poetry', buildingId: 'north', roomId: 'aula' };
			const { commits } = yield* client.CreateCourse({ ...poetry, exams: [] });
			yield* client.CourseDetails({ id: 'poetry' }, { atLeast: commits });
			const form = yield* page.open('/courses/logic/edit');
			const press = (at: Locator.Locator) => Effect.andThen(form.click(at), form.answered);
			yield* press(within(HtmlLocator.role('button', { name: /^Add/ })));
			const line = Locator.inside(surface, HtmlLocator.role('group', { name: /^Exam/ }));
			const at = (name: string) => Locator.inside(line, HtmlLocator.role('combobox', { name }));
			yield* press(at('Building'));
			yield* press(option('North'));
			yield* press(at('Room (optional)'));
			expect(form.root.all(HtmlLocator.role('option')).map(Locator.textOf)).toEqual([
				'Lab',
				'New room'
			]);
		})
	));
