import * as Layer from 'effect/Layer';
import { fieldTypes } from '#repo/fields';
import { CalendarDaysIcon, DoorOpenIcon, pagesOf, Sessions, SignIn, type ViewsOf } from '#repo/ui';
import { holds, SessionEnded } from './acting.ts';
import { DemoAdmin } from './admin.ts';
import { BookingSource } from './bookings/reads.ts';
import { ChoosePerson, personWith, ROLES } from './ChoosePerson.ts';
import { DemoClient } from './connection.ts';
import { RoomSource } from './rooms/reads.ts';

export const pagesWith = (views: ViewsOf<typeof DemoAdmin>) =>
	pagesOf(DemoAdmin, {
		title: 'Admin Panel',
		fieldTypes,
		sources: Layer.merge(BookingSource, RoomSource).pipe(Layer.provide(DemoClient)),
		person: personWith,
		holds,
		account: ({ name, role }) => ({ name, detail: ROLES[role].name }),
		views
	});

const pages = pagesWith({ Bookings: { icon: CalendarDaysIcon }, Rooms: { icon: DoorOpenIcon } });

export const { routes: AppRoute, home: HOME, printShapes } = pages;

export const DemoSessions = Sessions.layer({ ended: SessionEnded, home: HOME });

export const DemoPages = Layer.merge(pages.layer, SignIn.toLayer(ChoosePerson));
