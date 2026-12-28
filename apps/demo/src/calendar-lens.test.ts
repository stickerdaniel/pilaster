import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayChangeRooms, MayOpenRooms } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { button, surface, visit } from './testing/app.ts';
import { readsWith, sourceOf } from './testing/street.ts';

const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });
const Loan = Schema.Struct({ id: Schema.String, name: Schema.String, start: time, end: time });
const Reader = Schema.Struct({
	id: Schema.String,
	loanId: Schema.String.pipe(Admin.refersTo(() => Loan)),
	reader: Schema.String
});

class ReturnLoan extends Domain.Command('ReturnLoan', {
	middleware: [MayChangeRooms],
	input: { id: Schema.String }
}) {}
class Return extends Admin.Action('Return', {
	command: ReturnLoan,
	right: MayChangeRooms,
	on: Loan,
	title: 'Return',
	given: { id: 'id' }
}) {}

const { record, choices, ...reads } = readsWith(MayOpenRooms);
class Readers extends Admin.Lens('Readers', {
	schema: Reader,
	reads,
	record: { of: Loan, by: 'loanId' },
	list: ['reader'],
	sort: { by: 'reader' }
}) {}
class Loans extends Admin.Resource('Loans', {
	schema: Loan,
	right: MayOpenRooms,
	reads: { ...reads, record, choices },
	title: 'name',
	calendar: { start: 'start', end: 'end' },
	actions: [Return],
	lenses: [Readers]
}) {}
class LoanAdmin extends Admin.Panel('LoanAdmin', {
	serves: { commands: [ReturnLoan] },
	resources: [Loans]
}) {}

interface Asked {
	readonly filters: {
		readonly start?: readonly [{ readonly to: number }];
		readonly end?: readonly [{ readonly from: number }];
	};
}

const open = Effect.fn(function* (url: string) {
	const [start, end] = [9, 10].map((hour) => new Date(2027, 0, 6, hour).getTime()) as [
		number,
		number
	];
	const out = ['Globe', 'Atlas'].map((name) => ({ id: name.toLowerCase(), name, start, end }));
	const loans = (among = out) =>
		sourceOf('Loans', among, [], { Return: { _tag: 'Open' as const } });
	const readers = () =>
		sourceOf(
			'Readers',
			out.map(({ id }) => ({ id: `r-${id}`, loanId: id, reader: `Ada with ${id}` })),
			[]
		);
	const sources = Layer.merge(
		Layer.succeed(queriesOf(Loans).Source, {
			...loans(),
			list: ({ filters: { start, end } }: Asked) =>
				loans(
					out.filter(
						(loan) => loan.start <= (start?.[0].to ?? Infinity) && loan.end >= (end?.[0].from ?? 0)
					)
				).list(),
			get: (id: string) => loans().get(id),
			run: (_: unknown, { id }: { readonly id: string }) =>
				Effect.sync(() => {
					out.splice(
						out.findIndex((loan) => loan.id === id),
						1
					);
					return { reply: undefined, response: { kind: 'nothing', refers: [] } };
				})
		} as never),
		Layer.succeed(Readers.Source, {
			list: () => readers().list(),
			total: () => readers().total(),
			lastPage: () => readers().lastPage()
		} as never)
	);
	const views = pagesOf(LoanAdmin, {
		title: 'Loans',
		fieldTypes,
		sources,
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: '' })
	});
	const session = yield* visit('', { url, views });
	yield* session.answered;
	return session;
});

test('an action in the calendar changes a lens with rows of its own, and one in the lens the calendar', () =>
	Effect.gen(function* () {
		const CALENDAR = '/loans/calendar?view=week&day=2027-01-06';
		const session = yield* open(CALENDAR);
		const menu = HtmlLocator.role('navigation', { name: 'Menu' });
		const here = () =>
			session.root
				.all(Locator.inside(menu, Locator.attr('aria-current', 'page')))
				.map(Locator.textOf);
		const entry = Locator.attr('data-slot', 'calendar-entry');
		const entries = () =>
			session.root.all(entry).map((node) => /^[A-Z][a-z]+/.exec(Locator.textOf(node))?.[0]);
		const confirm = Effect.andThen(
			session.settled,
			Effect.andThen(session.click(Locator.inside(surface, button('Return'))), session.answered)
		);
		const go = (url: string) => Effect.andThen(session.follow(url), session.answered);
		expect(entries()).toEqual(['Atlas', 'Globe']);
		expect(here()).toEqual(['Calendar']);
		yield* go('/readers');
		expect(session.rows()).toHaveLength(2);
		expect(entries()).toEqual([]);
		expect(here()).toEqual(['Readers']);

		yield* go(CALENDAR);
		yield* session.click(Locator.and(entry, Locator.attr('aria-label', /^Atlas/)));
		yield* session.settled;
		yield* session.click(button('Return'));
		yield* confirm;
		expect(entries()).toEqual(['Globe']);
		yield* go('/readers');
		expect(session.rows()).toEqual([expect.stringContaining('Ada with globe')]);

		yield* session.click(button('Actions for globe'));
		yield* session.answered;
		yield* session.click(HtmlLocator.role('menuitem', { name: 'Return' }));
		yield* confirm;
		expect(session.rows()).toEqual([expect.stringContaining('No readers.')]);
		yield* go(CALENDAR);
		expect(entries()).toEqual([]);
	}).pipe(Effect.scoped, Effect.runPromise));
