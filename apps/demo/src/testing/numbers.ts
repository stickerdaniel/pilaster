import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { Accounts } from '../accounts/Accounts.ts';
import { DemoApi } from '../api.ts';
import { holds } from '../acting.ts';
import { Bookings } from '../bookings/Bookings.ts';
import { Checklists } from '../checklists/Checklists.ts';
import { Firms } from '../firms/Firms.ts';
import { Quotes } from '../firms/Quotes.ts';
import { personWith } from '../ChoosePerson.ts';
import { Locations } from '../locations/Locations.ts';
import { Held, HeldPerDay, RepairCost } from '../overview.ts';
import { DemoSources } from '../pages.ts';
import { Parts } from '../parts/Parts.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { Rooms } from '../rooms/Rooms.ts';

export class EndedPerDay extends Admin.Metric('EndedPerDay', {
	of: Bookings,
	title: 'Bookings ended',
	period: 'end',
	better: 'more',
	trend: true
}) {}

export class AllBookings extends Admin.Metric('AllBookings', {
	of: Bookings,
	title: 'All bookings',
	goal: 5
}) {}

export class InternalCost extends Admin.Metric('InternalCost', {
	of: Repairs,
	title: 'Coins for internal repairs',
	filters: { internal: [true] },
	sum: 'cost',
	goal: 10_000
}) {}

const resources = [
	Bookings,
	Rooms,
	Repairs,
	Parts,
	Locations,
	Accounts,
	Checklists,
	Firms,
	Quotes
] as const;

export const numbersPages = (cards: readonly Admin.AnyCard[]) =>
	pagesOf(
		class extends Admin.Panel('NumbersAdmin', {
			serves: DemoApi,
			resources,
			cards: cards as readonly []
		}) {},
		{
			title: 'Numbers',
			fieldTypes,
			sources: DemoSources,
			person: personWith,
			holds,
			account: ({ name }) => ({ name, detail: '' })
		}
	);

export const CARDS: readonly Admin.AnyCard[] = [
	{ besideListOf: Bookings, metrics: [EndedPerDay, Held] },
	{ besideListOf: Repairs, metrics: [InternalCost] },
	{ onRecordsOf: Rooms, through: 'roomId', metrics: [HeldPerDay, RepairCost] }
];
