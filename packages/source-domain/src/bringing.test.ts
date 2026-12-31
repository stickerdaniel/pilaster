import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import {
	ContactRecord,
	CustomerRecord,
	OfficeApi,
	openOffice,
	StepRecord,
	TicketRecord
} from './testing/office.ts';

const DAY = 86_400_000;
const LONG_AGO = Date.UTC(2015, 2, 1);
const MOVE = { commandId: 'move', by: { id: 'move', name: 'Move from the old office' } };

type Office = Effect.Success<typeof openOffice>;
const run = <A, E>(scenario: (office: Office) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(Effect.flatMap(openOffice, scenario)));

const customer = (
	id: string,
	more: Partial<Parameters<typeof CustomerRecord.bring>[0][0]> = {}
) => ({
	id,
	name: `Customer ${id}`,
	createdAt: LONG_AGO,
	...more
});
const contact = (id: string, customerId: string, more: { readonly knows?: string[] } = {}) => ({
	id,
	name: `Contact ${id}`,
	customerId,
	createdAt: LONG_AGO,
	...more
});

test('a person reads the old times in the list and on the page, and the history names the script', () =>
	run(({ ada, here, settled, customers }) =>
		Effect.gen(function* () {
			const rows = [
				customer('c1'),
				customer('c2', { changedAt: LONG_AGO + DAY }),
				customer('c3', { changedAt: LONG_AGO + DAY, archivedAt: LONG_AGO + 2 * DAY }),
				customer('c4', { changedAt: LONG_AGO, archivedAt: null })
			];
			const moved = yield* here(CustomerRecord.bring(rows, MOVE));
			expect(moved).toMatchObject({ brought: 4, left: [], differs: [] });
			const listed = yield* settled(customers, (found) => found.length === 4);
			expect(listed).toMatchObject([
				{ id: 'c1', createdAt: LONG_AGO, changedAt: LONG_AGO, archived: false },
				{ id: 'c2', createdAt: LONG_AGO, changedAt: LONG_AGO + DAY, archived: false },
				{
					id: 'c3',
					createdAt: LONG_AGO,
					archived: true,
					archivedAt: LONG_AGO + 2 * DAY,
					archivedBy: MOVE.by.name
				},
				{ id: 'c4', createdAt: LONG_AGO, changedAt: LONG_AGO, archived: false }
			]);
			const page = yield* ada.CustomerDetails({ id: 'c3' });
			expect(page?.history).toMatchObject([
				{ person: MOVE.by.name, at: LONG_AGO + 2 * DAY },
				{ person: MOVE.by.name, at: LONG_AGO + DAY },
				{ person: MOVE.by.name, at: LONG_AGO }
			]);
			const { reply } = yield* ada.UpdateCustomer({
				id: 'c2',
				revision: 2,
				changes: { name: 'Renamed' }
			});
			expect(reply.record).toEqual({ id: 'c2', revision: 3 });
		})
	));

test('a row that fails is named with its field and its reason, and stops no other row', () =>
	run(({ here, settled, customers }) =>
		Effect.gen(function* () {
			const { left, brought } = yield* here(
				CustomerRecord.bring(
					[
						customer('good'),
						customer('empty', { name: '' }),
						customer('unfit', { discount: 5, limit: 1 }),
						customer('throws', { name: 'Broken' }),
						{ id: 'missing', createdAt: LONG_AGO } as never,
						customer('stray', { colour: 'red' } as never),
						customer('early', { changedAt: LONG_AGO - 1 }),
						customer('away', { changedAt: LONG_AGO + DAY, archivedAt: LONG_AGO }),
						customer('future', { archivedAt: Date.now() + DAY }),
						customer('dated', { createdAt: '2015' as never }),
						customer('', {}),
						customer('alone', { contactId: 'nobody' }),
						customer('last')
					],
					MOVE
				)
			);
			expect(brought).toBe(2);
			expect(left.map(({ id, problems }) => [id, problems])).toEqual([
				['empty', [{ fields: ['name'], text: 'Enter a name.' }]],
				['unfit', [{ fields: ['discount'], text: 'A discount stays below the limit.' }]],
				['throws', [{ fields: [], text: expect.stringContaining('This check has a mistake') }]],
				['missing', [{ fields: ['name'], text: 'This value is missing.' }]],
				['stray', [{ fields: ['colour'], text: 'Customer has no such field.' }]],
				['early', [{ fields: ['changedAt'], text: 'This time lies before createdAt.' }]],
				['away', [{ fields: ['archivedAt'], text: 'This time lies before changedAt.' }]],
				[
					'future',
					[{ fields: ['archivedAt'], text: 'This time lies ahead of the clock of the server.' }]
				],
				[
					'dated',
					[
						{
							fields: ['createdAt'],
							text: 'Give a time as a whole number of milliseconds since 1970.'
						}
					]
				],
				['', [{ fields: ['id'], text: 'An ID is a text of 1 to 400 characters.' }]],
				['alone', [{ fields: ['contactId'], text: 'No contact has the ID nobody.' }]]
			]);
			expect(left.every(({ of }) => of === 'Customer')).toBe(true);
			const listed = yield* settled(customers, (found) => found.length === 2);
			expect(listed.map(({ id }) => id)).toEqual(['good', 'last']);
		})
	));

test('a list over its limit and an archive time without an archive stay out', () =>
	run(({ here }) =>
		Effect.gen(function* () {
			yield* here(CustomerRecord.bring([customer('c1')], MOVE));
			const knows = Array.from({ length: 51 }, (_, index) => `p${index}`);
			const { brought, left } = yield* here(
				ContactRecord.bring(
					[
						contact('many', 'c1', { knows }),
						{ ...contact('away', 'c1'), archivedAt: LONG_AGO } as never,
						contact('good', 'c1')
					],
					MOVE
				)
			);
			expect(brought).toBe(1);
			expect(left).toEqual([
				{
					of: 'Contact',
					id: 'many',
					problems: [
						{
							fields: ['knows'],
							text: 'This list holds at most 50, with those that you may not see.'
						}
					]
				},
				{
					of: 'Contact',
					id: 'away',
					problems: [{ fields: ['archivedAt'], text: 'This aggregate has no archive.' }]
				}
			]);
		})
	));

test('the answer of the last call counts and names the rows of each call', () =>
	run(({ here }) =>
		Effect.gen(function* () {
			const rows = (id: string) => [
				customer(id),
				customer(id, { name: 'Another with this ID' }),
				customer(`${id}-empty`, { name: '' })
			];
			const first = yield* here(CustomerRecord.bring(rows('c1'), MOVE));
			const last = yield* here(CustomerRecord.bring(rows('c2'), { ...MOVE, before: first }));
			expect(last).toMatchObject({
				brought: 2,
				left: [{ id: 'c1-empty' }, { id: 'c2-empty' }],
				differs: [
					{ of: 'Customer', id: 'c1', fields: ['name'] },
					{ of: 'Customer', id: 'c2', fields: ['name'] }
				]
			});
		})
	));

test('two moves that both find an ID free bring its record once', () =>
	run(({ here, settled, customers }) =>
		Effect.gen(function* () {
			const records = yield* here(CustomerRecord);
			const bothHaveRead = yield* Deferred.make<void>();
			let writers = 0;
			const moveWith = (commandId: string) => {
				let reads = 0;
				const get: typeof records.get = (id) =>
					Effect.tap(records.get(id), () => {
						reads += 1;
						if (reads === 2) writers += 1;
						if (writers === 2) Deferred.doneUnsafe(bothHaveRead, Effect.void);
						return reads === 2 ? Deferred.await(bothHaveRead) : Effect.void;
					});
				return CustomerRecord.bring([customer('c1')], { ...MOVE, commandId }).pipe(
					Effect.provideService(CustomerRecord, { ...records, get }),
					here
				);
			};
			const moves = yield* Effect.all([moveWith('one'), moveWith('two')], { concurrency: 2 });
			expect(writers).toBe(2);
			expect(moves.map(({ brought }) => brought).toSorted()).toEqual([0, 1]);
			for (const moved of moves) expect(moved).toMatchObject({ left: [], differs: [] });
			const listed = yield* settled(customers, (found) => found.length === 1);
			expect(listed).toMatchObject([{ id: 'c1', name: 'Customer c1', revision: 1 }]);
		})
	));

test('references to a later row, to the other table and in a circle hold in the end', () =>
	run(({ here, settled, customers, contacts }) =>
		Effect.gen(function* () {
			const first = yield* here(
				ContactRecord.bring(
					[
						contact('p1', 'c1', { knows: ['p2', 'p2', 'p1'] }),
						contact('p3', 'nowhere'),
						contact('p4', 'c1', { knows: ['p3'] })
					],
					MOVE
				)
			);
			expect(first.brought).toBe(0);
			expect(first.left.map(({ id }) => id)).toEqual(['p1', 'p3', 'p4']);
			const second = yield* here(
				ContactRecord.bring([contact('p2', 'c2')], { ...MOVE, before: first })
			);
			expect(second.brought).toBe(0);
			const third = yield* here(
				CustomerRecord.bring([customer('c1', { contactId: 'p1' })], { ...MOVE, before: second })
			);
			expect(third.brought).toBe(0);
			const last = yield* here(
				CustomerRecord.bring([customer('c2', { contactId: 'p2' })], { ...MOVE, before: third })
			);
			expect(last.brought).toBe(4);
			expect(last.left).toEqual([
				{
					of: 'Contact',
					id: 'p3',
					problems: [{ fields: ['customerId'], text: 'No customer has the ID nowhere.' }]
				},
				{
					of: 'Contact',
					id: 'p4',
					problems: [{ fields: ['knows'], text: 'No contact has the ID p3.' }]
				}
			]);
			const people = yield* settled(contacts, (found) => found.length === 2);
			expect(people).toMatchObject([
				{ id: 'p1', customerId: 'c1', knows: ['p2', 'p1'] },
				{ id: 'p2', customerId: 'c2' }
			]);
			const listed = yield* settled(customers, (found) => found.length === 2);
			expect(listed).toMatchObject([
				{ id: 'c1', contactId: 'p1' },
				{ id: 'c2', contactId: 'p2' }
			]);
		})
	));

test('a second run writes nothing over a record and names the rows that differ', () =>
	run(({ ada, here, settled, customers }) =>
		Effect.gen(function* () {
			const rows = [customer('c1'), customer('c2'), customer('c3')];
			yield* here(CustomerRecord.bring(rows, MOVE));
			expect(yield* here(CustomerRecord.bring(rows, MOVE))).toMatchObject({
				brought: 0,
				left: [],
				differs: []
			});
			yield* ada.UpdateCustomer({ id: 'c1', revision: 1, changes: { name: 'By Ada' } });
			const again = yield* here(
				CustomerRecord.bring(
					[
						customer('c1'),
						customer('c2', { limit: 7, archivedAt: LONG_AGO + DAY }),
						customer('c3', { name: '' }),
						customer('c4'),
						customer('c4', { name: 'Another with this ID' })
					],
					{ ...MOVE, commandId: 'other' }
				)
			);
			expect(again).toMatchObject({
				brought: 1,
				left: [],
				differs: [
					{ of: 'Customer', id: 'c1', fields: ['name'] },
					{ of: 'Customer', id: 'c2', fields: ['limit', 'archivedAt'] },
					{ of: 'Customer', id: 'c3', fields: ['name'] },
					{ of: 'Customer', id: 'c4', fields: ['name'] }
				]
			});
			const listed = yield* settled(
				customers,
				(found) => found.length === 4 && found[0]?.name === 'By Ada'
			);
			expect(listed).toMatchObject([
				{ id: 'c1', name: 'By Ada', revision: 2 },
				{ id: 'c2', limit: 0, archived: false, revision: 1 },
				{ id: 'c3', name: 'Customer c3', revision: 1 },
				{ id: 'c4', name: 'Customer c4', revision: 1 }
			]);
		})
	));

test('a value that the default makes for each record is no difference, and one of the row is', () =>
	run(({ here }) =>
		Effect.gen(function* () {
			const row = { id: 't1', listPlace: 3, createdAt: LONG_AGO };
			yield* here(TicketRecord.bring([row], MOVE));
			const second = yield* here(TicketRecord.bring([row], MOVE));
			expect(second).toMatchObject({ brought: 0, left: [], differs: [] });
			const other = yield* here(TicketRecord.bring([{ ...row, code: 'old code' }], MOVE));
			expect(other.differs).toEqual([{ of: 'Ticket', id: 't1', fields: ['code'] }]);
		})
	));

test('a record that a person made while its row waited stays as the person made it', () =>
	run(({ ada, here, settled, customers }) =>
		Effect.gen(function* () {
			const waiting = yield* here(
				CustomerRecord.bring([customer('c1', { contactId: 'p1' })], MOVE)
			);
			expect(waiting).toMatchObject({ brought: 0, left: [{ id: 'c1' }] });
			const own = { id: 'c1', name: 'By Ada', contactId: null, contract: null, photo: null };
			yield* ada.CreateCustomer(own);
			const last = yield* here(
				ContactRecord.bring([contact('p1', 'c1')], { ...MOVE, before: waiting })
			);
			expect(last).toMatchObject({ brought: 1, left: [] });
			const listed = yield* settled(customers, (found) => found.length === 1);
			expect(listed).toMatchObject([{ id: 'c1', name: 'By Ada', contactId: null, revision: 1 }]);
		})
	));

test('the first of two rows with one ID goes in, also when it waited for another table', () =>
	run(({ here, settled, customers }) =>
		Effect.gen(function* () {
			const first = yield* here(
				CustomerRecord.bring([customer('c1', { name: 'First', contactId: 'p1' })], MOVE)
			);
			const second = yield* here(
				CustomerRecord.bring([customer('c1', { name: 'Second' })], { ...MOVE, before: first })
			);
			expect(second).toMatchObject({
				brought: 0,
				left: [{ id: 'c1', problems: [{ fields: ['contactId'] }] }],
				differs: [{ of: 'Customer', id: 'c1', fields: ['name', 'contactId'] }]
			});
			const last = yield* here(
				ContactRecord.bring([contact('p1', 'c1')], { ...MOVE, before: second })
			);
			expect(last).toMatchObject({ brought: 2, left: [], differs: second.differs });
			const listed = yield* settled(customers, (found) => found.length === 1);
			expect(listed).toMatchObject([{ id: 'c1', name: 'First', contactId: 'p1' }]);
		})
	));

test('a record that was deleted for good stays deleted, and a new row that names it is left', () =>
	run(({ ada, here, settled, customers }) =>
		Effect.gen(function* () {
			const rows = [customer('c1'), customer('c2')];
			yield* here(CustomerRecord.bring(rows, MOVE));
			yield* ada.ArchiveCustomer({ id: 'c1' });
			yield* ada.DeleteCustomer({ id: 'c1' });
			const again = yield* here(CustomerRecord.bring(rows, { ...MOVE, commandId: 'other' }));
			expect(again).toMatchObject({ brought: 0, left: [], differs: [] });
			const people = yield* here(ContactRecord.bring([contact('p1', 'c1')], MOVE));
			expect(people.left).toEqual([
				{
					of: 'Contact',
					id: 'p1',
					problems: [{ fields: ['customerId'], text: 'The customer c1 was deleted for good.' }]
				}
			]);
			const both = yield* here(CustomerRecord.bring(rows, { ...MOVE, before: people }));
			expect(both).toMatchObject({ brought: 0, left: people.left });
			yield* settled(customers, (found) => found.length === 1);
			yield* Effect.sleep('100 millis');
			expect((yield* customers).map(({ id }) => id)).toEqual(['c2']);
		})
	));

test('the rows of an ordered list stand by their old places, also one that comes in a later run', () =>
	run(({ ada, here, settled, steps }) =>
		Effect.gen(function* () {
			yield* ada.CreateStep({ id: 'own', name: 'Made here' });
			const row = (id: string, listPlace: number, createdAt = LONG_AGO) => ({
				id,
				name: id,
				listPlace,
				createdAt
			});
			yield* here(StepRecord.bring([row('z', 0, LONG_AGO + DAY), row('a', 1), row('k', 3)], MOVE));
			const later = yield* here(
				StepRecord.bring([row('m', 2, LONG_AGO + 9 * DAY), row('b', -1)], MOVE)
			);
			expect(later.left).toMatchObject([{ id: 'b', problems: [{ fields: ['listPlace'] }] }]);
			const listed = yield* settled(steps, (found) => found.length === 5);
			expect(listed).toEqual(['z', 'a', 'm', 'k', 'own']);
			yield* ada.ReorderStep({ id: 'own', after: 'z', before: 'a' });
			yield* settled(steps, (found) => found[1] === 'own');
			const page = yield* ada.StepDetails({ id: 'z' });
			expect(page?.record).toMatchObject({
				createdAt: LONG_AGO + DAY,
				changedAt: LONG_AGO + DAY
			});
			expect(page?.history).toMatchObject([{ title: 'Created', person: MOVE.by.name }]);
			const own = yield* ada.StepDetails({ id: 'own' });
			expect(own?.history.map(({ title }) => title)).toEqual(['Moved', 'Created']);
		})
	));

test('a field with the name listPlace is a field where people make no order', () =>
	run(({ here }) =>
		Effect.gen(function* () {
			const row = { id: 't1', code: 'a', listPlace: 3, createdAt: LONG_AGO };
			const { left } = yield* here(
				CustomerRecord.bring([customer('c1', { listPlace: 3 } as never)], MOVE)
			);
			expect(left).toMatchObject([
				{ id: 'c1', problems: [{ fields: ['listPlace'], text: 'Customer has no such field.' }] }
			]);
			expect(yield* here(TicketRecord.bring([row], MOVE))).toMatchObject({ brought: 1, left: [] });
			const other = yield* here(TicketRecord.bring([row, { ...row, listPlace: 4 }], MOVE));
			expect(other.differs).toEqual([{ of: 'Ticket', id: 't1', fields: ['listPlace'] }]);
		})
	));

test('a row brings its files, and one that the storage lacks or holds otherwise is left', () =>
	run(({ ada, here, put, settled, customers }) =>
		Effect.gen(function* () {
			const contract = yield* put('c1', 'contract', 'application/pdf', 900);
			const photo = yield* put('c1', 'photo', 'image/png', 300);
			yield* put('c1', 'photo.small', 'image/jpeg', 30);
			const bare = yield* put('c2', 'bare', 'image/png', 300);
			const heavy = yield* put('c5', 'heavy', 'image/png', 300);
			yield* put('c5', 'heavy.small', 'image/jpeg', 200_001);
			const short = yield* put('c6', 'short', 'application/pdf', 900);
			const other = yield* put('c7', 'other', 'image/png', 300);
			const { left, brought } = yield* here(
				CustomerRecord.bring(
					[
						customer('c1', { contract, photo }),
						customer('c2', { photo: bare }),
						customer('c3', { contract }),
						customer('c4', { contract: { ...contract, key: 'Customer/c4/gone' } }),
						customer('c1b', { contract: { ...contract, type: 'text/csv' } }),
						customer('c5', { photo: heavy }),
						customer('c6', { contract: { ...short, size: 901 } }),
						customer('c7', { photo: { ...other, type: 'image/jpeg' } }),
						customer('c8', { contract: { ...contract, size: 1_000_001 } })
					],
					MOVE
				)
			);
			expect(brought).toBe(1);
			expect(left.map(({ id, problems }) => [id, problems[0]])).toEqual([
				[
					'c2',
					{
						fields: ['photo'],
						text: 'The storage has no small image/jpeg at Customer/c2/bare.small.'
					}
				],
				[
					'c3',
					{ fields: ['contract'], text: 'The key of this file has to begin with Customer/c3/' }
				],
				['c4', { fields: ['contract'], text: 'The storage has no file Customer/c4/gone.' }],
				['c1b', { fields: ['contract'], text: 'This field takes application/pdf.' }],
				[
					'c5',
					{
						fields: ['photo'],
						text: 'This field takes a picture with a small copy of up to 200 kB.'
					}
				],
				[
					'c6',
					{
						fields: ['contract'],
						text: 'The storage has Customer/c6/short as application/pdf with 900 bytes.'
					}
				],
				[
					'c7',
					{
						fields: ['photo'],
						text: 'The storage has Customer/c7/other as image/png with 300 bytes.'
					}
				],
				['c8', { fields: ['contract'], text: 'This field takes a file of up to 1 MB.' }]
			]);
			yield* settled(customers, (found) => found.length === 1);
			const opened = yield* ada.CustomerFile({ id: 'c1', key: contract.key });
			expect(opened).toMatchObject({ name: 'contract', type: 'application/pdf', size: 900 });
			const update = { id: 'c1', revision: 1, changes: { name: 'Keeps its files' } };
			expect((yield* ada.UpdateCustomer(update)).reply.record?.revision).toBe(2);
		})
	));

test('a row stays out when a person has uploaded a file for its ID', () =>
	run(({ ada, here }) =>
		Effect.gen(function* () {
			const file = { field: 'contract', type: 'application/pdf', size: 9 };
			yield* ada.RequestCustomerFile({ id: 'c1', ...file });
			const moved = yield* here(CustomerRecord.bring([customer('c1'), customer('c2')], MOVE));
			expect(moved.brought).toBe(1);
			expect(moved.left).toEqual([
				{
					of: 'Customer',
					id: 'c1',
					problems: [
						{
							fields: ['createdAt'],
							text: 'This ID has a file already that is newer than this time.'
						}
					]
				}
			]);
		})
	));

test('no command and no query of the api brings records', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			for (const client of [ada, yield* as('gil')])
				expect(Object.keys(client).filter((name) => /bring/i.test(name))).toEqual([]);
			expect(Object.keys(ada)).toContain('CreateCustomer');
			const { model } = OfficeApi as unknown as {
				readonly model: { readonly definitions: object };
			};
			expect(JSON.stringify(Object.keys(model.definitions))).not.toMatch(/bring/i);
		})
	));
