import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { partsChange } from '#repo/core';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { alert, input, picker, within } from '../testing/forms.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const RECEPTION = '10';
const [handover] = set.checklists;
const questions = handover?.questions ?? [];
type Question = (typeof questions)[number];
const [KEY, WINDOWS, CHAIRS, BOARD, BROKEN, HEATING] = questions.map(({ text }) => text);

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const lines = within(Locator.inside(Locator.attr('data-slot', 'sortable-list'), Locator.tag('li')));
const question = input('Question');
const status = Locator.and(within(Locator.tag('p')), Locator.attr('role', 'status'));

const openForm = (path = '/checklists/1/edit', person?: string) =>
	Effect.gen(function* () {
		const { url, client } = yield* startDemo(few);
		const session = yield* visit(url, { url: path, ...(person !== undefined && { person }) });
		yield* session.answered;
		const press = (name: string) =>
			Effect.andThen(session.click(within(button(name))), session.answered);
		const texts = (target: Locator.Locator) => session.root.all(target).map(Locator.textOf);
		return {
			client,
			session,
			press,
			toggle: (text = '') =>
				session.click(
					within(
						HtmlLocator.role('button', { name: new RegExp(`^\\d+\\s*${RegExp.escape(text)}`) })
					)
				),
			pick: (line: string, item: string) =>
				Effect.andThen(
					press(`Actions for ${line}`),
					Effect.andThen(
						session.click(HtmlLocator.role('menuitem', { name: item })),
						session.answered
					)
				),
			lines: () =>
				texts(lines).map((line) => line.replace(/(Move up)?(Move down)?Add below.*$/, '')),
			alerts: () => texts(alert),
			said: () => texts(status).join(' | '),
			stored: Effect.map(client.ChecklistDetails({ id: '1' }), (found) => found?.record),
			changeAs: (after: (before: readonly Question[]) => readonly Question[], revision = 1) =>
				client.UpdateChecklist({
					id: '1',
					revision,
					changes: { questions: partsChange(questions, after(questions)) }
				})
		};
	});

const textsIn = (record: { readonly questions?: readonly Question[] | undefined } | undefined) =>
	record?.questions?.map(({ text }) => text);

test('a person adds, changes, sorts and removes questions, and saves them with the record at once', () =>
	run(
		Effect.gen(function* () {
			const form = yield* openForm();
			const { session, press, pick, toggle, lines, said, client } = form;
			expect(lines()[0]).toBe(`1${KEY}Yes or no, Required`);
			yield* session.type(input('Title'), 'Handover');
			yield* pick('question 2', 'Move up');
			expect(said()).toContain(`${WINDOWS} is now number 1 of 6.`);
			yield* toggle(CHAIRS);
			yield* session.type(question, 'How many chairs?');
			yield* press('Remove question 3');
			expect(lines()[2]).toBe('How many chairs?RemovedRestore');
			expect(said()).toContain('How many chairs? removed.');
			yield* press('Restore How many chairs?');
			yield* pick('question 5', 'Remove');
			yield* press('Add question');
			yield* session.type(question, 'Is the light off?');
			yield* session.click(picker('Kind'));
			yield* session.click(HtmlLocator.role('option', { name: 'Yes or no' }));
			expect(said()).toContain('5 unsaved changes');
			expect(said()).toContain('Questions: 1 added, 1 changed, 1 removed, order changed');
			yield* press('Save');
			yield* session.expect(surface).toBeAbsent();
			const found = yield* client.ChecklistDetails({ id: '1' });
			expect(found?.record.title).toBe('Handover');
			expect(textsIn(found?.record)).toEqual([
				WINDOWS,
				KEY,
				'How many chairs?',
				BOARD,
				HEATING,
				'Is the light off?'
			]);
			expect(found?.record.revision).toBe(2);
		})
	));

test('a person creates a checklist together with its questions', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, alerts, pick } = yield* openForm('/checklists/new');
			yield* session.type(input('Title'), 'Kitchen handover');
			yield* press('Add question');
			yield* press('Create checklist');
			expect(alerts()).toEqual(['Enter a question.', 'Choose a kind.']);
			yield* session.type(question, 'Is the fridge empty?');
			yield* session.click(picker('Kind'));
			yield* session.click(HtmlLocator.role('option', { name: 'Yes or no' }));
			yield* press('Duplicate question 1');
			yield* session.type(question, 'Is the oven off?');
			yield* press('Close question 2');
			yield* pick('question 1', 'Add below');
			yield* press('Remove question 2');
			yield* press('Create checklist');
			yield* session.expect(surface).toBeAbsent();
			const { entries } = yield* client.ChecklistPage({
				search: 'Kitchen',
				filters: {},
				sort: { by: 'title', descending: false },
				take: 25,
				after: null
			});
			expect(entries.map(({ record }) => record.questions)).toMatchObject([
				[
					{ text: 'Is the fridge empty?', kind: 'yes or no', required: false },
					{ text: 'Is the oven off?', kind: 'yes or no', required: false }
				]
			]);
			const ids = entries.flatMap(({ record }) => record.questions?.map(({ id }) => id));
			expect(new Set(ids).size).toBe(2);
		})
	));

test('a refused question opens by itself, and the note under the form names it', () =>
	run(
		Effect.gen(function* () {
			const { session, press, toggle, lines, alerts, said } = yield* openForm();
			yield* toggle(HEATING);
			yield* session.type(question, ` ${WINDOWS} `);
			yield* press('Close question 6');
			yield* press('Save');
			expect(alerts()).toEqual(['Another question asks this already.']);
			expect(lines()[5]).toContain('1 problem');
			yield* session.expect(question).toHaveAttribute('aria-invalid', 'true');
			expect(said()).toContain('Not saved. Check question 6.');
			expect(said()).toContain('Questions: 1 changed');

			yield* press('Close question 6');
			yield* session.click(within(button('question 6')));
			yield* session.expect(question).toHaveValue(` ${WINDOWS} `);
			yield* press('Close question 6');
			yield* press('Save');
			yield* session.expect(question).toHaveValue(` ${WINDOWS} `);

			yield* session.type(question, 'Is the light off?');
			expect(alerts()).toEqual([]);
			expect(lines()[5]).not.toContain('problem');
		})
	));

test('two people change different questions, and both changes stay', () =>
	run(
		Effect.gen(function* () {
			const { session, press, toggle, pick, changeAs, stored } = yield* openForm();
			yield* toggle(KEY);
			yield* session.type(question, 'Is the key back?');
			yield* pick('question 2', 'Move down');
			yield* changeAs((before) => [
				...before.map((each) => (each.id === 'q5' ? { ...each, text: 'What is broken?' } : each)),
				{ id: 'new', text: 'Is the light off?', kind: 'yes or no', required: true }
			]);
			yield* press('Save');
			yield* session.expect(surface).toBeAbsent();
			expect(textsIn(yield* stored)).toEqual([
				'Is the key back?',
				CHAIRS,
				WINDOWS,
				BOARD,
				'What is broken?',
				HEATING,
				'Is the light off?'
			]);
		})
	));

test('the second person is asked at the field of the question that both changed', () =>
	run(
		Effect.gen(function* () {
			const { session, press, toggle, changeAs, alerts, stored } = yield* openForm();
			yield* toggle(CHAIRS);
			yield* session.type(question, 'Mine');
			yield* session.click(input('Required'));
			yield* press('Close question 3');
			yield* changeAs((before) =>
				before.map((each) =>
					each.id === 'q3'
						? { ...each, text: 'Theirs' }
						: each.id === 'q1'
							? { ...each, text: 'Is the key back?' }
							: each
				)
			);
			yield* press('Save');
			expect(alerts()).toEqual([expect.stringMatching(/changed it to Theirs while you typed\.$/)]);
			yield* session.expect(question).toHaveValue('Mine');
			yield* session.click(within(button('Use Theirs for question')));
			yield* session.expect(question).toHaveValue('Theirs');
			expect(alerts()).toEqual([]);
			yield* press('Save');
			yield* session.expect(surface).toBeAbsent();
			expect((yield* stored)?.questions?.slice(0, 3)).toMatchObject([
				{ text: 'Is the key back?' },
				{ text: WINDOWS },
				{ text: 'Theirs', required: false }
			]);
		})
	));

test('a question that somebody removed comes back only when the person keeps it', () =>
	run(
		Effect.gen(function* () {
			const { session, press, toggle, changeAs, alerts, lines, stored } = yield* openForm();
			yield* toggle(CHAIRS);
			yield* session.type(question, 'Mine');
			yield* changeAs((before) => before.filter(({ id }) => id !== 'q3'));
			yield* press('Save');
			expect(alerts()).toEqual([expect.stringMatching(/removed it while you typed\.$/)]);
			expect(lines()[2]).toContain('New');
			yield* press('Save');
			yield* session.expect(surface).toBeAbsent();
			expect(textsIn(yield* stored)).toEqual([KEY, WINDOWS, 'Mine', BOARD, BROKEN, HEATING]);
		})
	));

test('a question that both people brought back is asked about at that question', () =>
	run(
		Effect.gen(function* () {
			const { client, session, press, toggle, changeAs, alerts, stored } = yield* openForm();
			yield* toggle(CHAIRS);
			yield* session.type(question, 'Mine');
			const without = questions.filter(({ id }) => id !== 'q3');
			yield* changeAs(() => without);
			yield* press('Save');
			const back = questions.map((each) => (each.id === 'q3' ? { ...each, text: 'Theirs' } : each));
			yield* client.UpdateChecklist({
				id: '1',
				revision: 2,
				changes: { questions: partsChange(without, back) }
			});
			yield* press('Save');
			expect(alerts()).toEqual([expect.stringMatching(/while you typed\.$/)]);
			yield* session.expect(question).toHaveValue('Mine');
			yield* press('Save');
			yield* session.expect(surface).toBeAbsent();
			expect(textsIn(yield* stored)).toEqual([KEY, WINDOWS, 'Mine', BOARD, BROKEN, HEATING]);
		})
	));

test('a question that somebody changed goes only when the person removes it again', () =>
	run(
		Effect.gen(function* () {
			const { session, press, pick, changeAs, alerts, lines, stored } = yield* openForm();
			yield* pick('question 3', 'Remove');
			yield* changeAs((before) =>
				before.map((each) => (each.id === 'q3' ? { ...each, text: 'Theirs' } : each))
			);
			yield* press('Save');
			expect(alerts()).toEqual([expect.stringMatching(/changed it to Theirs while you typed\.$/)]);
			expect(lines()[2]).toContain('Theirs');
			yield* session.expect(within(button('Use theirs for Theirs'))).toBeAbsent();
			yield* press('Keep it removed for Theirs');
			expect(alerts()).toEqual([]);
			yield* press('Restore Theirs');
			yield* press('Save');
			expect(textsIn(yield* stored)).toEqual([KEY, WINDOWS, 'Theirs', BOARD, BROKEN, HEATING]);
		})
	));

test('two people sort the questions, and the second is asked about the order', () =>
	run(
		Effect.gen(function* () {
			const { session, press, pick, changeAs, alerts, lines, stored } = yield* openForm();
			yield* pick('question 1', 'Move down');
			yield* changeAs((before) => before.toReversed());
			yield* press('Save');
			expect(alerts()).toEqual([expect.stringMatching(/changed the order while you typed\.$/)]);
			yield* session.click(within(button('Use their order')));
			expect(lines()[0]).toContain(HEATING);
			expect(alerts()).toEqual([]);
			yield* press('Cancel');
			expect(textsIn(yield* stored)?.[0]).toBe(HEATING);
		})
	));

test('the questions stand without buttons for a person who may only read them', () =>
	run(
		Effect.gen(function* () {
			const { session, press, stored } = yield* openForm('/checklists/1/edit', RECEPTION);
			const table = within(HtmlLocator.role('region', { name: 'Questions' }));
			yield* session.expect(table).toExist();
			yield* session.expect(lines).toBeAbsent();
			yield* session.expect(within(button('Add question'))).toBeAbsent();
			yield* session.type(input('Title'), 'Handover');
			yield* press('Save');
			expect(yield* stored).toMatchObject({ title: 'Handover', questions });
		})
	));

test('a new question that goes again leaves nothing to save', () =>
	run(
		Effect.gen(function* () {
			const { session, press, said } = yield* openForm();
			yield* press('Add question');
			expect(said()).toContain('Questions: 1 added');
			yield* press('Remove question 7');
			expect(said()).toContain('No unsaved changes');
			yield* press('Cancel');
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('leaving the form with a changed question asks first', () =>
	run(
		Effect.gen(function* () {
			const { session, press, pick } = yield* openForm();
			yield* pick('question 1', 'Move down');
			yield* press('Cancel');
			yield* session
				.expect(HtmlLocator.role('alertdialog', { name: 'Discard what you typed?' }))
				.toExist();
		})
	));
