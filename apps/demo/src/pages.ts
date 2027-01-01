import * as Layer from 'effect/Layer';
import { Component } from 'effect/ui';
import { fieldTypes } from '#repo/fields';
import {
	BriefcaseIcon,
	CalendarDaysIcon,
	DoorOpenIcon,
	KeyIcon,
	ListIcon,
	ListOrderedIcon,
	MapPinIcon,
	WrenchIcon
} from '#repo/components';
import { pagesOf, Sessions, type ViewsOf } from '#repo/ui';
import { Accounts } from './accounts/Accounts.ts';
import { CurrentPerson, holds, SessionEnded } from './acting.ts';
import { DemoAdmin } from './admin.ts';
import { BookingSource } from './bookings/reads.ts';
import { Checklists } from './checklists/Checklists.ts';
import { ROLES } from './ChoosePerson.ts';
import { demo, DemoClient } from './connection.ts';
import { Firms } from './firms/Firms.ts';
import { Quotes } from './firms/Quotes.ts';
import { Locations } from './locations/Locations.ts';
import { Parts } from './parts/Parts.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';

export const DemoSources = Layer.mergeAll(
	BookingSource,
	demo.sources(Rooms, Repairs, Parts, Locations, Accounts, Checklists, Firms, Quotes)
).pipe(Layer.provide(demo.layer), Layer.provide(DemoClient));

const HouseRulesPage = Component.lazy('HouseRulesPage', () =>
	import('./house-rules-page.ts').then(({ HouseRulesPage }) => HouseRulesPage)
);

export const pagesWith = (
	views: Omit<ViewsOf<typeof DemoAdmin>, 'HouseRules'>,
	sources: typeof DemoSources = DemoSources,
	base?: string
) =>
	pagesOf(DemoAdmin, {
		title: 'Pilaster admin',
		logo: new URL('./brand/sign.svg', import.meta.url).href,
		fieldTypes,
		sources,
		person: CurrentPerson,
		holds,
		account: ({ name, role }) => ({ name, detail: ROLES[role].name }),
		...(base && { base }),
		views: { ...views, HouseRules: { page: HouseRulesPage } }
	});

const views = {
	Bookings: { icon: CalendarDaysIcon },
	Rooms: { icon: DoorOpenIcon },
	Repairs: { icon: WrenchIcon },
	Parts: { icon: ListIcon },
	Locations: { icon: MapPinIcon },
	Accounts: { icon: KeyIcon },
	Checklists: { icon: ListOrderedIcon },
	Firms: { icon: BriefcaseIcon }
};

export const pagesFrom = (sources: typeof DemoSources, base?: string) =>
	pagesWith(views, sources, base);
export const pages = pagesFrom(DemoSources);

export const { routes: AppRoute, home: HOME } = pages;

export const DemoSessions = Sessions.layer({
	ended: SessionEnded,
	home: HOME,
	title: pages.title,
	logo: pages.logo,
	person: CurrentPerson
});
