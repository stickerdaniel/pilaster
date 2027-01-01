import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { carry, holds, MayListBookings } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { visit } from './app.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

export const OFFICE = '1';
export const RECEPTION = '10';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const Loan = Schema.Struct({
	id: Schema.String,
	item: Schema.String,
	holder: Schema.String,
	state: Admin.Choice({ out: 'Out', back: 'Back' }),
	due: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	fee: Schema.Int
});
class LoanRecord extends Records.Aggregate('Loan', {
	schema: Loan,
	right: MayListBookings,
	access: { due: { hidden: ({ person }) => person.role === 'reception' } }
}) {}

class Late extends Records.Filter('Late', {
	from: LoanRecord,
	title: 'Due',
	choices: {
		overdue: { title: 'Overdue', where: ({ now }) => ({ state: 'out', due: { lt: now } }) }
	}
}) {}

class Keeper extends Records.Filter('Keeper', {
	from: LoanRecord,
	title: 'Kept by',
	choices: {
		mine: { title: 'You', where: ({ person }) => ({ holder: person.name }) },
		dear: { title: 'Somebody who pays', where: () => ({ fee: { gt: 0 } }) }
	}
}) {}

class Place extends Records.Filter('Place', {
	from: LoanRecord,
	choices: {
		away: { title: 'Put away', where: () => ({ archived: true }) },
		out: { title: 'With somebody', where: () => ({ state: 'out' }) }
	}
}) {}

class Lent extends Records.Lens('Lent', {
	from: LoanRecord,
	title: 'Lent out',
	where: () => ({ state: 'out' }),
	filters: [Late, Keeper]
}) {}

class Loans extends Records.Resource('Loans', {
	from: LoanRecord,
	right: MayListBookings,
	title: 'item',
	list: ['item', 'holder', 'state'],
	filters: ['state', Late, Keeper, Place],
	editInList: ['holder'],
	onMany: ['Archive', 'Restore'],
	sorts: ['item'],
	lenses: [Lent],
	sharesViews: MayListBookings
}) {}

class OverdueLoans extends Admin.Metric('OverdueLoans', {
	of: Loans,
	filters: { Late: ['overdue'] }
}) {}

class AllLoans extends Admin.Metric('AllLoans', { of: Loans }) {}

class Desk extends Admin.Dashboard('Desk', {
	metrics: [OverdueLoans, AllLoans],
	startsWith: 'last 30 days'
}) {}

const resources = Records.all(Loans);
class Lending extends Domain.Model('Lending', resources) {}
class LendingApi extends Domain.Api('LendingApi', { model: Lending }) {}
class LendingAdmin extends Admin.Panel('LendingAdmin', {
	serves: LendingApi,
	resources: [Loans],
	dashboards: [Desk]
}) {}

const lending = connect(LendingApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Lending.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.merge(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openLending = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	const people = [
		{ id: OFFICE, name: 'Arlo Ashdown', role: 'office', teamIds: [] },
		{ id: RECEPTION, name: 'Bea Birch', role: 'reception', teamIds: [] }
	] as const;
	yield* persons.write(people.map((row) => ({ id: row.id, row, stream: 'script', seq: 1 })));
	const clientOf = (person: string) =>
		Effect.provide(
			LendingApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${person}:script`)))
		);
	const client = withRows(yield* clientOf(OFFICE), LendingApi, services);
	const now = Date.now();
	const loan = { state: 'out', holder: 'Cleo Crane', due: now + 2 * DAY, fee: 0 } as const;
	for (const each of [
		{ ...loan, id: 'awl', item: 'Awl', due: now - DAY, holder: 'Arlo Ashdown' },
		{ ...loan, id: 'bow', item: 'Bow', due: now - DAY, state: 'back' },
		{ ...loan, id: 'cap', item: 'Cap', due: now - HOUR, fee: 5 },
		{ ...loan, id: 'dye', item: 'Dye' }
	] as const)
		yield* client.CreateLoan(each);
	const inProcess = besideThePage(LendingApi, services);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(LendingAdmin, {
		title: 'Lending',
		fieldTypes,
		sources: lending.sources(Loans).pipe(Layer.provide(lending.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Lending' })
	});
	return {
		client,
		views,
		keeps: Effect.fnUntraced(function* (
			person: string,
			filters: { readonly [name in string]: readonly string[] }
		) {
			const view = { id: 'kept', name: 'Kept', resource: 'Loans', search: '', filters, sort: null };
			yield* (yield* clientOf(person)).PilasterArrange({
				id: person,
				changes: [{ _tag: 'KeepView', view }]
			});
		}),
		open: (url: string, options: { readonly person?: string } = {}) =>
			Effect.tap(
				visit('', { url, person: OFFICE, views, measured: true, ...options }),
				({ answered }) => answered
			)
	};
});
