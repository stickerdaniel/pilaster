import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { Component } from 'effect/ui';
import { pagesOf } from '#repo/ui';
import { CurrentPerson, holds, MayChangeRooms, MayOpenRooms } from '../src/acting.ts';
import { HouseRulesPage } from '../src/house-rules-page.ts';
import { Records } from '../src/records.ts';
import { screensOf } from './screens.ts';

const aTime = { admin: { kind: 'dateTime' } } as const;

const Loan = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	start: Schema.Int.annotate(aTime),
	end: Schema.Int.annotate(aTime)
});
class LoanRecord extends Records.Aggregate('Loan', {
	schema: Loan,
	right: MayOpenRooms,
	deletes: MayChangeRooms
}) {}

class LongLoans extends Records.Lens('LongLoans', {
	from: LoanRecord,
	where: () => ({ name: 'Atlas' })
}) {}

class Loans extends Records.Resource('Loans', {
	from: LoanRecord,
	right: MayOpenRooms,
	title: 'name',
	calendar: { start: 'start', end: 'end' },
	imports: MayChangeRooms,
	lenses: [LongLoans]
}) {}

class AllLoans extends Admin.Metric('AllLoans', { of: Loans }) {}
class Figures extends Admin.Dashboard('Figures', { metrics: [AllLoans] }) {}
class OpeningHours extends Admin.Page('OpeningHours') {}

const resources = Records.all(Loans);
class Library extends Domain.Model('Library', resources) {}
class LibraryApi extends Domain.Api('LibraryApi', { model: Library }) {}
class LibraryAdmin extends Admin.Panel('LibraryAdmin', {
	serves: LibraryApi,
	resources: [Loans],
	dashboards: [Figures],
	pages: [OpeningHours]
}) {}

const { routes } = pagesOf(LibraryAdmin, {
	title: 'Library',
	fieldTypes,
	sources: null as never,
	person: CurrentPerson,
	holds,
	account: ({ name }) => ({ name, detail: '' }),
	views: { OpeningHours: { page: Component.lazy('Hours', async () => HouseRulesPage) } }
});

test('each list, lens, calendar, import, form and page of a panel is a screen', () => {
	const screens = screensOf(routes.routes);

	expect(screens.map(({ group, name, path }) => [group, name, path])).toEqual([
		['The panel', 'Figures', '/figures'],
		['The panel', 'Opening hours', '/opening-hours'],
		['The panel', 'Sign in', '/sign-out'],
		['The panel', 'Account menu', '/'],
		['The panel', 'Search', '/'],
		['The panel', 'Page not found', '/nowhere'],
		['Loans', 'List', '/loans'],
		['Loans', 'Long loans', '/long-loans'],
		['Loans', 'Calendar', '/loans/calendar'],
		['Loans', 'Import', '/loans/import'],
		['Loans', 'Record', '/loans/:id'],
		['Loans', 'Edit', '/loans/:id/edit'],
		['Loans', 'New', '/loans/new']
	]);
});

test('no picture shows a record that another picture has open for a change', () => {
	const rowsOf = (name: string) =>
		screensOf(routes.routes).find((screen) => screen.name === name)?.rows;
	const opened = Object.values(rowsOf('Record') ?? {});
	const changed = Object.values(rowsOf('Edit') ?? {});

	expect(new Set(changed).size).toBe(2);
	expect(opened.filter((row) => changed.includes(row))).toEqual([]);
});
