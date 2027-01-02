import * as Effect from 'effect/Effect';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { actionsOf, currentAfter, problemsOf } from '#repo/core/internal';
import { FieldClosed } from '#repo/source-domain';
import { surface } from './testing/app.ts';
import { GUEST, Orders } from './testing/board.ts';
import { alert, input, openForms, picker, within } from './testing/forms.ts';

const plain = {
	id: 'bread',
	title: 'Bread',
	code: 'B-1',
	gift: null,
	wrap: '',
	seal: '',
	cost: null,
	note: null,
	boxes: null
};

const opened = Effect.gen(function* () {
	const { client, visit } = yield* openForms;
	const order = Effect.map(client.OrderDetails({ id: 'bread' }), (found) => found?.record);
	const stocked = (values: object = {}) =>
		Effect.gen(function* () {
			const atLeast = yield* client.CreateOrder({ ...plain, ...values });
			yield* client.OrderDetails({ id: 'bread' }, { atLeast });
		});
	const all = Effect.map(
		client.OrderPage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 25,
			after: null
		}),
		({ entries }) => entries.map(({ record }) => record)
	);
	return { client, visit, order, stocked, all };
});

const SET_LATER = 'Will be set when you save';
const LOST = 'You can no longer change this. It will not be saved.';

test('a yes or no that may be empty offers yes, no and nothing, and each is stored as chosen', () =>
	Effect.gen(function* () {
		const { visit, order, stocked } = yield* opened;
		yield* stocked();
		const session = yield* visit('/orders/bread');
		yield* session.pressButton('Edit');
		yield* session.expect(picker('Gift (optional)')).toHaveText('Choose a gift');
		yield* session.type(input('Title (optional)'), 'Rye bread');
		yield* session.submit('Save');
		expect(yield* order).toMatchObject({ title: 'Rye bread', gift: null });
		for (const [choice, gift] of [
			['Yes', true],
			['No', false],
			['None', null]
		] as const) {
			yield* session.pressButton('Edit');
			yield* session.pick('Gift (optional)', choice);
			yield* session.submit('Save');
			expect(yield* order).toMatchObject({ gift });
		}
	}).pipe(Effect.scoped, Effect.runPromise));

test('a new record says which values the server makes, and stores them', () =>
	Effect.gen(function* () {
		const { visit, all } = yield* opened;
		const session = yield* visit('/orders/new');
		yield* session.expect(input('Code (optional)')).toHaveAttribute('placeholder', SET_LATER);
		yield* session.expect(picker('Express (optional)')).toHaveText(SET_LATER);
		yield* session.type(input('Title (optional)'), 'Bread');
		yield* session.submit('Create order');
		const other = yield* visit('/orders/new');
		yield* other.type(input('Title (optional)'), 'Cake');
		yield* other.pick('Express (optional)', 'No');
		yield* other.submit('Create order');
		const express = (yield* all).map(({ title, express }) => [title, express]);
		expect(new Map(express as Iterable<[string, boolean]>)).toEqual(
			new Map([
				['Bread', true],
				['Cake', false]
			])
		);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a code that can be set once is open in a new record, and locked after', () =>
	Effect.gen(function* () {
		const { client, visit, all } = yield* opened;
		const session = yield* visit('/orders/new');
		yield* session.expect(input('Code (optional)')).toHaveAttribute('readonly', false);
		yield* session.type(input('Code (optional)'), 'B-7');
		yield* session.submit('Create order');
		const [made] = yield* all;
		expect(made).toMatchObject({ code: 'B-7' });
		const { id = '' } = made ?? {};
		const page = yield* visit(`/orders/${id}/edit`);
		yield* page.expect(input('Code')).toHaveAttribute('readonly', '');
		const changes = { code: 'B-8' };
		expect(yield* Effect.flip(client.UpdateOrder({ id, revision: 1, changes }))).toMatchObject({
			_tag: 'FieldClosed',
			field: 'code'
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action starts with the defaults of its inputs, and leaves an untouched nothing alone', () =>
	Effect.gen(function* () {
		const { visit, order, stocked } = yield* opened;
		yield* stocked({ title: null });
		const session = yield* visit('/orders/bread');
		yield* session.pressButton('Pack');
		yield* session.expect(input('Boxes')).toHaveValue('3');
		yield* session.submit('Pack order');
		yield* session.expect(surface).toBeAbsent();
		expect(yield* order).toMatchObject({ boxes: 3, title: null, revision: 2 });
		yield* session.pressButton('Pack');
		yield* session.type(input('Boxes'), '5');
		yield* session.submit('Pack order');
		yield* session.pressButton('Pack');
		yield* session.expect(input('Boxes')).toHaveValue('5');
	}).pipe(Effect.scoped, Effect.runPromise));

test('a rule reads the newest value of a field that an own action does not ask for', () =>
	Effect.gen(function* () {
		const { client, visit, stocked } = yield* opened;
		yield* stocked({ express: false });
		const session = yield* visit('/orders/bread');
		yield* session.streamed;
		yield* session.pressButton('Pack');
		const changes = { express: true };
		const atLeast = yield* client.UpdateOrder({ id: 'bread', revision: 1, changes });
		yield* client.OrderDetails({ id: 'bread' }, { atLeast });
		yield* session.streamed;
		yield* session.type(input('Wrap (optional)'), 'Crate');
		yield* session.expect(input('Boxes')).toHaveAttribute('readonly', '');
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action asks again for a stored value that its input cannot empty', () =>
	Effect.gen(function* () {
		const { client, visit, order, stocked } = yield* opened;
		yield* stocked({ cost: 50 });
		const session = yield* visit('/orders/bread');
		yield* session.pressButton('Pack');
		yield* session.type(input('Cost'), '');
		yield* session.submit('Pack order');
		yield* session.expect(within(Locator.text('Enter a cost.'))).toExist();
		expect(yield* order).toMatchObject({ cost: 50, revision: 1 });
		yield* client.CreateOrder({ ...plain, id: 'cake' });
		const other = yield* visit('/orders/cake');
		yield* other.pressButton('Pack');
		yield* other.type(input('Cost (optional)'), '');
		yield* other.submit('Pack order');
		yield* other.expect(surface).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('the answer for a record names a field that a hidden value locks, and the form locks it', () =>
	Effect.gen(function* () {
		const { client, visit, stocked } = yield* opened;
		yield* stocked({ cost: 50, note: 'Careful' });
		yield* client.UpdateOrder({ id: 'bread', revision: 1, changes: { cost: 500 } });
		const session = yield* visit('/orders/bread/edit', GUEST);
		yield* session.expect(input('Note')).toHaveAttribute('readonly', '');
		yield* session.expect(input('Cost')).toBeAbsent();
		yield* session.expect(Locator.text('500', { exact: false })).toBeAbsent();
		yield* client.CreateOrder({ ...plain, id: 'cake', cost: 50 });
		const cheap = yield* visit('/orders/cake/edit', GUEST);
		yield* cheap.expect(input('Note (optional)')).toHaveAttribute('readonly', false);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a text that will not be sent locks no other field', () =>
	Effect.gen(function* () {
		const { visit, order, stocked } = yield* opened;
		yield* stocked();
		const session = yield* visit('/orders/bread/edit');
		yield* session.type(input('Wrap (optional)'), 'Red');
		yield* session.expect(input('Seal')).toHaveAttribute('readonly', '');
		yield* session.pick('Gift (optional)', 'No');
		yield* session.expect(within(Locator.text(LOST))).toExist();
		yield* session.type(input('Seal (optional)'), 'Wax');
		yield* session.submit('Save');
		yield* session.submit('Save');
		yield* session.expect(surface).toBeAbsent();
		expect(yield* order).toMatchObject({ gift: false, wrap: '', seal: 'Wax' });
	}).pipe(Effect.scoped, Effect.runPromise));

test.each([
	['the title that was typed', '1', 'Bread', 'Bread created'],
	['no title', '1', '', 'The order created'],
	['a title that the person may not see', GUEST, undefined, 'The order created']
])('the message after a create says %s and no ID', (_, person, title, message) =>
	Effect.gen(function* () {
		const { visit, all } = yield* opened;
		const session = yield* visit('/orders/new', person);
		if (title !== undefined) yield* session.type(input('Title (optional)'), title);
		yield* session.submit('Create order');
		yield* session.expect(Locator.text(message)).toExist();
		const [made] = yield* all;
		yield* session.expect(Locator.text(`${made?.id} created`, { exact: false })).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise)
);

test.each([
	['Edit', 'Save'],
	['Pack', 'Pack order']
])('%s says why the server refuses, in the words of the library', (name, submit) =>
	Effect.gen(function* () {
		const { client, visit, stocked } = yield* opened;
		yield* stocked();
		const session = yield* visit('/orders/bread');
		yield* session.pressButton(name);
		yield* session.type(input('Wrap (optional)'), 'Red');
		yield* client.ArchiveOrder({ id: 'bread' });
		yield* session.submit(submit);
		yield* session
			.expect(alert)
			.toHaveText(/Arlo Ashdown archived it\. Nobody can change an archived order\.$/);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test('each form of a resource has the same sentence for a closed field', () => {
	const about = { label: () => '', shown: () => '' };
	const refused = { _tag: 'FieldClosed', field: 'wrap' };
	const told = actionsOf(Orders)
		.filter(({ command }) => command.rejects.some((rejection) => rejection === FieldClosed))
		.map((action) => [
			action.actionName,
			problemsOf(action, refused, about).map(({ at, text }) => [at, text()])
		]);
	const sentence = [[['wrap'], 'You do not have the right to set this.']];
	expect(told).toEqual([
		['Create', sentence],
		['Edit', sentence],
		['Pack', sentence]
	]);
});

test('a person who may not read the changed record is told to open it again', () => {
	const about = { label: () => '', shown: () => 'Blue' };
	const refused = { _tag: 'ChangedMeanwhile', record: {}, changes: [{ field: 'wrap' }] };
	const told = problemsOf(Orders.update, refused, about).map(({ at, text }) => [at, text()]);
	expect(told).toEqual([
		[['wrap'], 'Somebody changed it. Close this form and open the order again.']
	]);
	expect(currentAfter(Orders.update, refused)).toBeUndefined();
});
