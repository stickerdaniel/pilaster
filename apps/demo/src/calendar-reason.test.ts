import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayChangeRooms, MayOpenRooms } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { button, visit } from './testing/app.ts';
import { readsWith, sourceOf } from './testing/street.ts';

const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });
const Loan = Schema.Struct({ id: Schema.String, name: Schema.String, start: time, end: time });
interface Asked {
	readonly filters: {
		readonly start?: readonly [{ readonly to: number }];
		readonly end?: readonly [{ readonly from: number }];
	};
}

const at = (hour: number) => new Date(2027, 0, 6, hour).getTime();
const ENTRY = Locator.attr('data-slot', 'calendar-entry');

const open = (why: Schema.String | Schema.optionalKey<Schema.String>) =>
	Effect.gen(function* () {
		class ChangeLoan extends Domain.Command('ChangeLoan', {
			middleware: [MayChangeRooms],
			input: { id: Schema.String, start: time, end: time, why }
		}) {}
		class Edit extends Admin.Action('Edit', {
			command: ChangeLoan,
			right: MayChangeRooms,
			on: Loan,
			title: 'Edit',
			given: { id: 'id' }
		}) {}
		class Loans extends Admin.Resource('Loans', {
			schema: Loan,
			right: MayOpenRooms,
			reads: readsWith(MayOpenRooms),
			title: 'name',
			calendar: { start: 'start', end: 'end' },
			update: Edit
		}) {}
		const LoanAdmin = Admin.Panel('LoanAdmin', {
			serves: { commands: [ChangeLoan] },
			resources: [Loans]
		});
		const loan = { id: 'atlas', name: 'Atlas', start: at(9), end: at(10) };
		const loans = (among = [loan]) =>
			sourceOf('Loans', among, [], { Edit: { _tag: 'Open' as const } });
		const views = pagesOf(LoanAdmin, {
			title: 'Loans',
			fieldTypes,
			sources: Layer.succeed(queriesOf(Loans).Source, {
				...loans(),
				list: ({ filters: { start, end } }: Asked) =>
					loans(
						loan.start <= (start?.[0].to ?? Infinity) && loan.end >= (end?.[0].from ?? 0)
							? [loan]
							: []
					).list()
			} as never),
			person: personWith,
			holds,
			account: ({ name }) => ({ name, detail: '' })
		});
		const session = yield* visit('', { url: '/loans/calendar?view=week&day=2027-01-06', views });
		yield* session.answered;
		return session;
	});

test.each([
	['a reason that may stay empty', Schema.optionalKey(Schema.String), 'in time'],
	['a reason', Schema.String.check(Schema.isNonEmpty()), undefined]
] as const)('an action to edit that asks for %s decides whether an entry moves', (_, why, moves) =>
	Effect.gen(function* () {
		const session = yield* open(why);
		expect(session.root.all(ENTRY).map((entry) => entry.attrs?.['data-moves'])).toEqual([moves]);
		yield* session.click(ENTRY);
		yield* session.settled;
		yield* session.expect(button('Edit')).toExist();
	}).pipe(Effect.scoped, Effect.runPromise)
);
