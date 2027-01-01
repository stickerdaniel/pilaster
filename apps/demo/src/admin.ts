import * as Admin from '#repo/core';
import { Accounts } from './accounts/Accounts.ts';
import { Bookings } from './bookings/Bookings.ts';
import { DemoApi } from './api.ts';
import { Checklists } from './checklists/Checklists.ts';
import { Firms } from './firms/Firms.ts';
import { Quotes } from './firms/Quotes.ts';
import { HouseRules } from './house-rules.ts';
import { Locations } from './locations/Locations.ts';
import { Held, HeldPerDay, OpenRepairs, Overview, PartPrice, RepairCost } from './overview.ts';
import { Parts } from './parts/Parts.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';

export class DemoAdmin extends Admin.Panel('DemoAdmin', {
	serves: DemoApi,
	resources: [Bookings, Rooms, Repairs, Parts, Locations, Accounts, Checklists, Firms, Quotes],
	dashboards: [Overview],
	cards: [
		{ inRowsOf: Rooms, through: 'roomId', metrics: [OpenRepairs, Held] },
		{ onRecordsOf: Rooms, through: 'roomId', metrics: [HeldPerDay, RepairCost] },
		{ besideListOf: Parts, metrics: [PartPrice] }
	],
	pages: [HouseRules]
}) {}
