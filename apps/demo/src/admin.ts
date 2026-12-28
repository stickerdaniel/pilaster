import * as Admin from '#repo/core';
import { Bookings } from './bookings/Bookings.ts';
import { DemoApi } from './api.ts';
import { Checklists } from './checklists/Checklists.ts';
import { HouseRules } from './house-rules.ts';
import { Locations } from './locations/Locations.ts';
import { Held, Overview } from './overview.ts';
import { Parts } from './parts/Parts.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';

export class DemoAdmin extends Admin.Panel('DemoAdmin', {
	serves: DemoApi,
	resources: [Bookings, Rooms, Repairs, Parts, Locations, Checklists],
	dashboards: [Overview],
	cards: [{ inRowsOf: Rooms, through: 'roomId', metrics: [Held] }],
	pages: [HouseRules]
}) {}
