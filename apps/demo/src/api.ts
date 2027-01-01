import * as Domain from '@alchemy.run/domain';
import {
	BookingDetail,
	BookingEdit,
	BookingRepetition,
	BookingSubmission,
	codeAggregates,
	RoomCalendar
} from './booking.ts';
import { Accounts } from './accounts/Accounts.ts';
import { CalendarLinks, RoomLink } from './calendar-link.ts';
import { PersonRecord, TeamRecord } from './directory.ts';
import { Checklists } from './checklists/Checklists.ts';
import { Firms } from './firms/Firms.ts';
import { Quotes } from './firms/Quotes.ts';
import { Locations } from './locations/Locations.ts';
import { NewParts } from './parts/new-parts.ts';
import { Parts } from './parts/Parts.ts';
import { Repairs } from './repairs/Repairs.ts';
import { RoomAddition, RoomEdit } from './room.ts';
import { Records } from './records.ts';
import { RequestCount, RequestLastPage, RequestPage } from './rooms/requests.ts';
import { Rooms } from './rooms/Rooms.ts';
import {
	BookingActions,
	BookingCount,
	BookingLastPage,
	BookingList,
	BookingOptions,
	BookingPage,
	BookingPageWithoutWait,
	BookingRecord,
	BookingTally
} from './queries.ts';
import { BookingIndex, DirectoryIndex } from './indexes.ts';

export const resources = Records.all(
	Rooms,
	Repairs,
	Parts,
	Locations,
	Accounts,
	Checklists,
	Firms,
	Quotes
);

export class Demo extends Domain.Model('Demo', {
	aggregates: [
		RoomCalendar,
		...codeAggregates,
		CalendarLinks,
		TeamRecord,
		PersonRecord,
		...resources.aggregates
	],
	decisions: [
		BookingSubmission,
		BookingEdit,
		BookingRepetition,
		RoomAddition,
		RoomEdit,
		RoomLink,
		...resources.decisions
	],
	views: [BookingDetail, ...resources.views],
	projections: [BookingIndex, DirectoryIndex, ...resources.projections],
	queries: [
		BookingList,
		BookingPage,
		BookingPageWithoutWait,
		BookingCount,
		BookingTally,
		BookingLastPage,
		BookingRecord,
		BookingActions,
		BookingOptions,
		RequestPage,
		RequestCount,
		RequestLastPage,
		...resources.queries
	],
	policies: [...resources.policies, NewParts],
	sagas: resources.sagas,
	rewrites: resources.rewrites,
	compactions: resources.compactions
}) {}

export class DemoApi extends Domain.Api('DemoApi', { model: Demo }) {}
