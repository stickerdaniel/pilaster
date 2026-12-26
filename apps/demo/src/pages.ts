import * as Layer from 'effect/Layer';
import { fieldTypes } from '#repo/fields';
import {
	CalendarDaysIcon,
	DoorOpenIcon,
	MapPinIcon,
	pagesOf,
	queriesOf,
	Sessions,
	SignIn,
	WrenchIcon,
	type ViewsOf
} from '#repo/ui';
import { holds, SessionEnded } from './acting.ts';
import { DemoAdmin } from './admin.ts';
import { BookingSource } from './bookings/reads.ts';
import { ChoosePerson, personWith, ROLES } from './ChoosePerson.ts';
import { demo, DemoClient } from './connection.ts';
import { Locations } from './locations/Locations.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';

export const DemoSources = Layer.mergeAll(
	BookingSource,
	Layer.effect(queriesOf(Rooms).Source, demo.source(Rooms)),
	Layer.effect(queriesOf(Repairs).Source, demo.source(Repairs)),
	Layer.effect(queriesOf(Locations).Source, demo.source(Locations))
).pipe(Layer.provide(demo.layer), Layer.provide(DemoClient));

export const pagesWith = (views: ViewsOf<typeof DemoAdmin>) =>
	pagesOf(DemoAdmin, {
		title: 'Admin Panel',
		fieldTypes,
		sources: DemoSources,
		person: personWith,
		holds,
		account: ({ name, role }) => ({ name, detail: ROLES[role].name }),
		views
	});

const pages = pagesWith({
	Bookings: { icon: CalendarDaysIcon },
	Rooms: { icon: DoorOpenIcon },
	Repairs: { icon: WrenchIcon },
	Locations: { icon: MapPinIcon }
});

export const { routes: AppRoute, home: HOME, printShapes } = pages;

export const DemoSessions = Sessions.layer({ ended: SessionEnded, home: HOME });

export const DemoPages = Layer.merge(pages.layer, SignIn.toLayer(ChoosePerson));
