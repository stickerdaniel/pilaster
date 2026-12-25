import * as Admin from '#repo/core';
import { Bookings } from './bookings/Bookings.ts';
import { DemoApi } from './demo.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';

export class DemoAdmin extends Admin.Panel('DemoAdmin', {
	serves: DemoApi,
	resources: [Bookings, Rooms, Repairs]
}) {}
