import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { partsChange } from '#repo/core';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { input, within } from '../testing/forms.ts';
import { openHall } from '../testing/machines.ts';
import { startDemo } from '../testing/server.ts';
import { placeFor, png } from '../testing/uploads.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const RECEPTION = '10';
const [handover] = set.checklists as [(typeof set.checklists)[number]];
const [first] = handover.questions as [(typeof handover.questions)[number]];
const questions = ['One', 'Two', 'Three', 'Four'].map((text) => ({ ...first, id: text, text }));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const titles = within(Locator.attr('data-at', 'line'));
const statuses = within(HtmlLocator.role('status'));

const openForm = (asked = questions, person?: string) =>
	Effect.gen(function* () {
		const { url, client } = yield* startDemo({
			...set,
			bookings: set.bookings.slice(0, 8),
			checklists: [{ ...handover, questions: asked }]
		});
		const session = yield* visit(url, {
			url: '/checklists/1/edit',
			...(person !== undefined && { person })
		});
		yield* session.answered;
		const press = (name: string) =>
			Effect.andThen(session.click(within(button(name))), session.answered);
		const texts = (target: Locator.Locator) => session.root.all(target).map(Locator.textOf);
		return {
			client,
			session,
			press,
			order: () =>
				texts(within(Locator.attr('data-part'))).flatMap(
					(text) => /One|Two|Three|Four/.exec(text)?.[0] ?? []
				),
			said: () => texts(statuses).join(' | '),
			stored: Effect.map(client.ChecklistDetails({ id: '1' }), (found) =>
				found?.record.questions?.map(({ text }) => text)
			),
			remove: (line: string) =>
				Effect.andThen(
					press(`Actions for ${line}`),
					Effect.andThen(
						session.click(HtmlLocator.role('menuitem', { name: 'Remove' })),
						session.answered
					)
				)
		};
	});

test('a question passes a removed one, which keeps its place and comes back with its values', () =>
	run(
		Effect.gen(function* () {
			const { session, press, remove, order, said, stored } = yield* openForm();
			yield* remove('question 2');
			yield* session.expect(within(button('Move question 4'))).toBeAbsent();
			expect(session.root.all(within(Locator.attr('data-sortable-handle')))).toHaveLength(3);
			yield* press('Move question 3');
			expect(said()).toContain('Four lifted from number 3 of 3.');
			yield* press('Move question 1');
			expect(order()).toEqual(['Four', 'One', 'Two', 'Three']);
			expect(said()).toContain('Four is now number 1 of 3.');
			yield* press('Restore Two');
			expect(said()).toContain('Two restored as number 3.');
			yield* press('Save');
			expect(yield* stored).toEqual(['Four', 'One', 'Two', 'Three']);
		})
	));

test('a person hears the removed question that a lifted one goes below', () =>
	run(
		Effect.gen(function* () {
			const { session, press, remove, said } = yield* openForm();
			yield* remove('question 2');
			yield* press('Move question 1');
			yield* session.press('ArrowDown');
			expect(said()).toContain('One will go to number 1 of 3, below Two, which is removed.');
			yield* session.press('ArrowDown');
			expect(said()).toContain('One will go to number 2 of 3.');
		})
	));

test('a single question has no handle, and a second one brings it', () =>
	run(
		Effect.gen(function* () {
			const { session, press, remove } = yield* openForm(questions.slice(0, 2));
			const handles = within(Locator.attr('data-sortable-handle'));
			expect(session.root.all(handles)).toHaveLength(2);
			yield* remove('question 2');
			yield* session.expect(titles).toExist();
			yield* session.expect(handles).toBeAbsent();
			yield* press('Add question');
			expect(session.root.all(handles)).toHaveLength(2);
		})
	));

test('a person who may only read the questions sees no handle', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* openForm(questions, RECEPTION);
			yield* session.expect(within(input('Title'))).toExist();
			yield* session.expect(within(Locator.attr('data-sortable-handle'))).toBeAbsent();
		})
	));

test('the second of two people who sorted sees the order of the other, and can take back the own', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, order, said, stored } = yield* openForm();
			yield* press('Move question 1');
			yield* press('Move question 2');
			expect(order()).toEqual(['Two', 'One', 'Three', 'Four']);
			yield* client.UpdateChecklist({
				id: '1',
				revision: 1,
				changes: { questions: partsChange(questions, questions.toReversed()) }
			});
			yield* press('Save');
			expect(order()).toEqual(['Two', 'One', 'Three', 'Four']);
			yield* press('Use their order');
			expect(order()).toEqual(['Four', 'Three', 'Two', 'One']);
			yield* press('Use your order');
			expect(order()).toEqual(['Two', 'One', 'Three', 'Four']);
			expect(said()).toContain('Your order is back.');
			yield* session.expect(within(button('Use your order'))).toBeAbsent();
			yield* press('Save');
			expect(yield* stored).toEqual(['Two', 'One', 'Three', 'Four']);
		})
	));

test('a picture that uploads arrives in its part while the line moves', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			const { commits: atLeast } = yield* hall.client.CreateMachine({
				id: 'saw',
				name: 'Saw',
				manual: null,
				pictures: [],
				drawings: ['Front', 'Back'].map((title) => ({ id: title, title, file: null }))
			});
			yield* hall.client.MachineDetails({ id: 'saw' }, { atLeast });
			const session = yield* hall.open('/machines/saw/edit');
			const onItsWay = within(HtmlLocator.role('progressbar'));
			const count = (target: Locator.Locator) => session.root.all(target).length;
			const eventually = (isTrue: () => boolean) =>
				session.until(
					Effect.promise(() => pause(2)).pipe(Effect.repeat({ until: isTrue }), Effect.asVoid)
				);
			yield* session.click(within(HtmlLocator.role('button', { name: /^1\s*Untitled drawing/ })));
			const release = yield* hall.uploads.hold;
			yield* session.drop(placeFor('File (optional)'), { files: [png('front.png')] });
			yield* eventually(() => count(onItsWay) === 1);
			yield* session.pressButton('Move drawing 1');
			yield* session.pressButton('Move drawing 2');
			expect(count(onItsWay)).toBe(1);
			yield* release;
			yield* session.pressButton('Save');
			yield* eventually(() => count(surface) === 0);
			const found = yield* hall.client.MachineDetails({ id: 'saw' });
			expect(found?.record.drawings).toMatchObject([
				{ id: 'Back', file: null },
				{ id: 'Front', file: { name: 'front.png' } }
			]);
			expect(hall.uploads.sent).toEqual(['front.png']);
			expect(hall.uploads.cut).toEqual([]);
		})
	));
