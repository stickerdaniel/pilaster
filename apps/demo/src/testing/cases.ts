import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { Source } from '#repo/core';
import { collect, type SourcesOf } from '#repo/harness';
import { Caller, queriesOf } from '#repo/ui';
import { Accounts } from '../accounts/Accounts.ts';
import { tokenOf } from '../acting.ts';
import { DemoAdmin } from '../admin.ts';
import type { Booking, BookingStatus } from '../booking.ts';
import { Bookings } from '../bookings/Bookings.ts';
import { personWith } from '../ChoosePerson.ts';
import { ApiUrl } from '../connection.ts';
import type { FixtureSet } from '../fixtures.ts';
import { Checklists } from '../checklists/Checklists.ts';
import { Firms } from '../firms/Firms.ts';
import { Quotes } from '../firms/Quotes.ts';
import { Locations } from '../locations/Locations.ts';
import { DemoSources } from '../pages.ts';
import { Parts } from '../parts/Parts.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { Room } from '../room.ts';
import { Rooms } from '../rooms/Rooms.ts';
import { startDemo } from './server.ts';

const HOUR = 3_600_000;
const NOON = Date.UTC(2027, 0, 4, 12);

const [office, manager, member, reception, porter] = ['1', '2', '6', '10', '13'].map(
	personWith
) as [
	ReturnType<typeof personWith>,
	ReturnType<typeof personWith>,
	ReturnType<typeof personWith>,
	ReturnType<typeof personWith>,
	ReturnType<typeof personWith>
];

const room = (id: string, name: string, differs: Partial<Room> = {}): Room => ({
	...Schema.decodeSync(Room)({
		id,
		name,
		title: { en: name, de: '' },
		capacity: 8,
		icom: false,
		rate: 12,
		description: { en: '', de: '' },
		notes: '',
		status: 'open'
	}),
	...differs
});

const repair = (id: string, internal: boolean): FixtureSet['repairs'][number] => ({
	id,
	title: `Repair ${id}`,
	roomId: '1',
	description: '',
	cost: null,
	due: null,
	affects: [],
	trades: [],
	partIds: ['1', '2'],
	tags: [],
	internal,
	revision: 1,
	archived: false
});

const part = (id: string, internal: boolean): FixtureSet['parts'][number] => ({
	id,
	name: `Part ${id}`,
	price: null,
	madeIn: null,
	shopPage: null,
	photo: null,
	dataSheet: null,
	sizes: [],
	pictures: [],
	internal,
	revision: 1,
	archived: false
});

const account = (id: string, password: string | null): FixtureSet['accounts'][number] => ({
	id,
	name: `Account ${id}`,
	username: 'desk',
	website: null,
	password,
	recovery: null,
	note: null,
	createdAt: NOON - 40 * 24 * HOUR,
	changedAt: null
});

const booking = (id: string, status: BookingStatus, { id: personId, teamIds } = member) => {
	const start = NOON + Number(id) * 24 * HOUR;
	return {
		id,
		code: `BK-${id}`,
		roomId: '1',
		personId,
		teamId: teamIds[0] ?? '',
		reason: 'Planning session',
		status,
		start,
		end: start + HOUR,
		revision: 1
	} satisfies Booking;
};

const set: FixtureSet = {
	rooms: [
		room('1', 'Amber Studio'),
		room('2', 'Birch Lounge', { icom: true }),
		room('3', 'Cobalt Lab', { status: 'closed' })
	],
	repairs: [repair('1', false), repair('2', true)],
	parts: [part('1', false), part('2', true)],
	formerParts: [],
	locations: [
		{
			id: '1',
			name: 'Amber Kitchen',
			floor: 'Level 1, wing A',
			slug: null,
			contact: null,
			address: null,
			details: [],
			doorSign: '',
			oldText: '',
			revision: 1,
			archived: false
		},
		{
			id: '2',
			name: 'Amber Terrace',
			slug: null,
			contact: null,
			address: null,
			details: [],
			doorSign: '',
			floor: null,
			oldText: '',
			revision: 1,
			archived: false
		}
	],
	accounts: [account('1', 'Quagmire-7-fig'), account('2', null)],
	checklists: [
		{
			id: '1',
			title: 'Room handover',
			active: true,
			questions: [{ id: 'q1', text: 'Is the key back?', kind: 'yes or no', required: true }],
			revision: 1,
			archived: false
		}
	],
	firms: ['Halden Heating', 'Copper Lane'].map((name, index) => ({
		id: String(index + 1),
		name,
		city: 'Hamburg',
		contact: null,
		revision: 1,
		archived: false
	})),
	quotes: [{ repair: '1', firm: '1', price: 120, day: '2027-01-04' }],
	teams: ['1', '2', '3', '4', '6'].map((id) => ({ id, name: `Team ${id}` })),
	persons: [office, manager, member, reception, porter],
	bookings: [
		booking('1', 'requested'),
		booking('2', 'confirmed'),
		booking('3', 'declined'),
		booking('4', 'canceled'),
		booking('5', 'requested', office),
		booking('6', 'confirmed', manager)
	]
};

type RoomField = keyof Room;

const holdingBack = (
	source: Source<typeof Rooms>,
	withheld: readonly RoomField[]
): Source<typeof Rooms> => {
	const held = <Each extends { readonly withheld?: readonly RoomField[] }>(row: Each) => ({
		...row,
		withheld: [...(row.withheld ?? []), ...withheld]
	});
	return {
		...source,
		list: (listing, cursor) =>
			Effect.map(source.list(listing, cursor), (page) => ({
				...page,
				entries: page.entries.map(held)
			})),
		get: (id) => Effect.map(source.get(id), Option.map(held))
	};
};

const sourcesOver = Effect.fn(function* (
	url: string,
	person: string,
	withheld: readonly RoomField[]
) {
	const caller = Layer.succeed(Caller, {
		token: Effect.succeed(tokenOf(person, 'cases')),
		person: Effect.succeed(JSON.stringify(personWith(person))),
		learning: (call) => call,
		isStored: Effect.succeed(true),
		whileSignedIn: (call) => call,
		followSignedIn: (changes) => changes
	});
	const context = yield* Layer.build(
		DemoSources.pipe(Layer.provide([Layer.succeed(ApiUrl, url), caller, FetchHttpClient.layer]))
	);
	return {
		Bookings: Context.get(context, queriesOf(Bookings).Source),
		Rooms: holdingBack(Context.get(context, queriesOf(Rooms).Source), withheld),
		Repairs: Context.get(context, queriesOf(Repairs).Source),
		Parts: Context.get(context, queriesOf(Parts).Source),
		Locations: Context.get(context, queriesOf(Locations).Source),
		Accounts: Context.get(context, queriesOf(Accounts).Source),
		Checklists: Context.get(context, queriesOf(Checklists).Source),
		Firms: Context.get(context, queriesOf(Firms).Source),
		Quotes: Context.get(context, queriesOf(Quotes).Source)
	} satisfies SourcesOf<typeof DemoAdmin>;
});

const PERSONS: Readonly<Record<string, typeof office>> = {
	Office: office,
	Reception: reception,
	Member: member
};

export const justMember = { Member: member };
export const justOffice = { Office: office };
export const justPorter = { Porter: porter };

const BOOKING_STATES: Readonly<Record<string, string>> = {
	requested: '1',
	confirmed: '2',
	declined: '3',
	canceled: '4',
	"requested, somebody else's": '5'
};

export const demoCases = ({
	persons = PERSONS,
	bookingStates = BOOKING_STATES,
	commands = true,
	withheld = [] as readonly RoomField[],
	server = Effect.map(startDemo(set), ({ url }) => url)
} = {}) => {
	const sent = <Input>(...inputs: readonly Input[]) => (commands ? inputs : []);
	return Effect.scoped(
		collect(DemoAdmin, {
			clock: new Date(NOON).toISOString(),
			persons,
			seesAll: office,
			start: Effect.map(
				server,
				(url) =>
					({ id }) =>
						sourcesOver(url, id, withheld)
			),
			resources: {
				Bookings: {
					states: bookingStates,
					inputs: {
						Create: {
							opened: [{}, { personId: office.id }, { personId: manager.id }],
							sent: sent({
								roomId: '1',
								personId: manager.id,
								teamId: '3',
								start: NOON,
								end: NOON + HOUR,
								code: '',
								reason: 'Quarterly review'
							})
						},
						Edit: { sent: sent({ teamId: '1', reason: 'Pitch rehearsal' }) },
						Confirm: { sent: sent({}) },
						Decline: { sent: sent({ message: 'The room is closed that day.' }) },
						Cancel: { sent: sent({}) },
						Remove: { sent: sent({}) }
					}
				},
				Rooms: {
					states: { open: '1', 'open, intercom rings': '2', closed: '3' },
					inputs: {
						Create: {
							sent: sent({ name: 'Dune Workshop', capacity: 4, icom: false, rate: null, notes: '' })
						},
						Edit: { sent: sent({ capacity: 10 }) },
						Close: { sent: sent({}) },
						LinkCalendar: { sent: sent({}) },
						LinkCalendars: { sent: sent({}) }
					}
				},
				Repairs: {
					states: { 'for everybody': '1', internal: '2' },
					inputs: {
						Create: {
							sent: sent({
								title: 'Lamp flickers',
								roomId: '2',
								description: '',
								cost: null,
								due: null,
								internal: false
							})
						},
						Edit: { sent: sent({ cost: 40 }) },
						Archive: { sent: sent({}) }
					}
				},
				Parts: {
					states: { 'for everybody': '1', internal: '2' },
					inputs: {
						Create: { sent: sent({ name: 'Hinge', internal: false }) },
						Edit: { sent: sent({ name: 'Long hinge' }) },
						Archive: { sent: sent({}) }
					}
				},
				Locations: {
					states: { 'on a floor': '1', 'without a floor': '2' },
					inputs: {
						Create: { sent: sent({ name: 'Birch Kitchen', floor: null }) },
						Edit: { sent: sent({ floor: 'Level 2, wing A' }) },
						Archive: { sent: sent({}) }
					}
				},
				Accounts: {
					states: { 'with a password': '1', 'without one': '2' },
					inputs: {
						Create: {
							sent: sent({
								name: 'Key cabinet',
								username: 'keys',
								website: null,
								password: null,
								recovery: null,
								note: null
							})
						},
						Edit: { sent: sent({ note: 'Beside the front desk.' }) },
						Archive: { sent: sent({}) }
					}
				},
				Checklists: {
					states: { 'with a question': '1' },
					inputs: {
						Create: { sent: sent({ title: 'Stand handover', active: true, questions: [] }) },
						Edit: { sent: sent({ active: false }) },
						Archive: { sent: sent({}) }
					}
				},
				Firms: {
					states: { 'with a quote': '1', 'without a quote': '2' },
					inputs: {
						Create: { sent: sent({ name: 'Keystone Locks', city: 'Bremen', contact: null }) },
						Edit: { sent: sent({ city: 'London' }) },
						Archive: { sent: sent({}) }
					}
				},
				Quotes: {
					states: { linked: '1:1' },
					inputs: {
						Add: {
							sent: sent({ repair: ['1'], firm: ['2'], price: 95, day: '2027-01-05' })
						},
						Edit: { sent: sent({ price: 110 }) },
						Remove: { sent: sent({}) }
					}
				}
			}
		})
	);
};
