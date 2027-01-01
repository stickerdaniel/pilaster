import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { occupies, type Booking, type BookingStatus } from './booking.ts';
import type { ChecklistRecord } from './checklists/Checklists.ts';
import { dayOf } from './day.ts';
import type { Person, Team } from './directory.ts';
import type { FirmRecord } from './firms/firm.ts';
import type { LocationRecord } from './locations/Locations.ts';
import { BOOKING_TERM, ONE_TEAM, persons, RARE_PERSON, teams, THREE_TEAMS } from './persons.ts';
import { dataSheet } from './parts/data-sheet.ts';
import { pictureOf } from './parts/pictures.ts';
import type { PartRecord } from './parts/part.ts';
import type { RepairRecord } from './repairs/repair.ts';
import type { Room } from './room.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PAGE = 25;

const ROOM_WORDS = ['Amber', 'Birch', 'Cobalt', 'Dune', 'Ember', 'Fjord', 'Grove', 'Heath'];
const ROOM_KINDS = ['Studio', 'Workshop', 'Lounge', 'Lab'] as const;
const ROOM_TYPES = {
	Studio: 'studio',
	Workshop: 'workshop',
	Lounge: 'meeting',
	Lab: 'lab'
} as const;
const CRAFTS = ['wood', 'metal', null, 'electronics', 'textile'] as const;
const PRICE_FACTORS = [1.25, 1, 1.5, 0.8, 1];
const ROOM_TITLES = [
	{ en: 'Photo studio', de: 'Fotostudio' },
	{ en: 'Wood workshop', de: 'Holzwerkstatt' },
	{ en: 'Quiet lounge', de: 'Ruhige Lounge' },
	{ en: 'Test lab', de: 'Testlabor' }
];
const ROOM_DESCRIPTIONS = [
	{
		en: `## Light from the north

The studio has a white backdrop and two lamps. **Leave the blinds open** when you go.

- The lamps are in the grey cabinet
- The backdrop rolls up with the crank on the left
- Tripods stay in the room

Read the [booking rules](https://northwharf.example/rules) before you bring guests. For a longer series, take the whole morning.

### Afterwards

Put the lamps back only when they are cold.`,
		de: `## Licht von Norden

Im Studio stehen eine weiße Leinwand und zwei Lampen. **Lasst die Jalousien offen**, wenn ihr geht.

- Die Lampen liegen im grauen Schrank
- Die Leinwand rollt ihr mit der Kurbel links auf
- Stative bleiben im Raum

Lest die [Buchungsregeln](https://northwharf.example/rules), bevor ihr Gäste mitbringt. Für eine längere Serie nehmt ihr den ganzen Vormittag.

### Danach

Räumt die Lampen erst weg, wenn sie kalt sind.`
	},
	{
		en: 'Four benches and a band saw. The saw needs a **short briefing** at the reception.',
		de: 'Vier Werkbänke und eine Bandsäge. Für die Säge gibt es eine **kurze Einweisung** am Empfang.'
	},
	{ en: '', de: '' },
	{
		en: 'Two fume hoods and a sink. Bring your own gloves.',
		de: ''
	}
];
const ROOM_EQUIPMENT = [
	{
		en: `- Two lamps with **soft boxes**
- A white backdrop, 3 m wide
- Three tripods`,
		de: `- Zwei Lampen mit **Softboxen**
- Eine weiße Leinwand, 3 m breit
- Drei Stative`
	},
	{
		en: 'A band saw, a drill press and *four* benches. Gloves and glasses are in the red cabinet.',
		de: 'Eine Bandsäge, eine Ständerbohrmaschine und *vier* Werkbänke. Handschuhe und Brillen liegen im roten Schrank.'
	},
	{ en: 'A screen with HDMI and a whiteboard.', de: '' },
	{ en: '', de: '' }
];
const SHORTEST = [15, 30, 30];
const LONGEST = [180, 240, 480, 1440];
const SLOT = 15;
const NOTICES = [90, 0, -15, 1440];
const PAUSES = [0, 15, 30];
const DAYTIME = { opensAt: '08:00', closesAt: '20:00' };
const AFTERNOON = { opensAt: '13:00', closesAt: '17:30' };
const ALL_DAY = { opensAt: null, closesAt: null };
const ROOM_TERM = 'Lantern';
const ROOM_NOTES = [
	'Projector and whiteboard. The key hangs at the reception.',
	'',
	'Workbenches along the window. Please clear them after use.',
	'Quiet room, no phone calls.'
];
const REPAIRS = [
	'Heating stays cold',
	'Door handle loose',
	'Projector flickers',
	'Window does not close',
	'Lamp above the table broken',
	'Lock sticks',
	'Whiteboard scratched'
];
const AFFECTED: ReadonlyArray<Repair['affects']> = [
	['heating', 'noise'],
	['access'],
	['light'],
	['heating', 'noise'],
	['light'],
	['access'],
	[]
];
const TRADES: ReadonlyArray<Repair['trades']> = [
	['plumbing', 'electrics'],
	['carpentry', 'locks'],
	['electrics', 'network'],
	['carpentry', 'glazing'],
	['electrics'],
	['locks'],
	[]
];
const REPAIR_TAGS = [
	['Winter', 'Under warranty'],
	['Quick fix'],
	['Spare part ordered'],
	['Winter', 'Under warranty'],
	['Quick fix', 'Ladder needed'],
	[],
	['Cosmetic']
];
const INTERNAL_TAGS = ['Supplier dispute'];
const REPAIR_NOTES = [
	`## Before the technician comes

The technician needs the room for **two hours**. Please prepare it:

- Move the tables away from the wall
- Take the plants out
- Leave the key at the reception

The [house rules](https://northwharf.example/rules) name who may open the technical room.

### Afterwards

Try the repair once and write here what is still missing.`,
	'',
	'Reported by three teams this week.',
	'The technician needs the room for two hours. Please move the tables away from the wall before.',
	`Reported by *three* teams this week:

1. The light flickers in the morning.
2. The switch by the door stays warm.`
];
const DAYS_OVERDUE = 3;
const dueAt = (reference: number, index: number) =>
	dayOf(reference + ((index % 40) - DAYS_OVERDUE) * DAY);
const PLACES = ['Kitchen', 'Corridor', 'Print corner', 'Storage', 'Terrace'];
const OLD_TEXTS = [
	`<div class="content">
<h1>A kitchen for everybody</h1>
<p style="color: #333">Cook, eat and talk here. <b>Wipe the table</b> when you go, and read the <a href="https://northwharf.example/kitchen?from=old" target="_top">rules of the kitchen</a> first.</p>
<ul><li>Two hobs and an oven</li><li>Cups for 30 people</li></ul>
<script>track('kitchen')</script>
<p>Is something broken? <a href="mailto:desk@northwharf.example">Write to the desk</a>.</p>
</div>`,
	'',
	'<p>The key is at the <em>reception</em>.<br>Bring it back the same day.</p>'
];
const DOOR_SIGNS = [
	`{
  "display": "kitchen-1",
  "language": "en",
  "brightness": { "day": 80, "night": 15 },
  "messages": [
    "Wipe the table when you go",
    "The dishwasher runs at 18:00"
  ],
  "showNextBooking": false
}`,
	'',
	`{
  "display": "corridor-1",
  "showNextBooking": true
}`
];
const LEVELS = 5;
const WINGS = ['A', 'B', 'C', 'D', 'E', 'F'];
const AFTER_ALL = '~';
const NEW_LOCATION = { name: 'Acorn Kitchen', floor: 'Level 5, wing A' };
const REASONS = ['Planning session', 'Customer interview', 'Prototype review', 'Pitch rehearsal'];

const RARE_BOOKINGS = [10, 200, 400];
const REVISIONS = { requested: 1, confirmed: 2, declined: 2, canceled: 3 } as const;
const STATUSES: BookingStatus[] = [
	'confirmed',
	'requested',
	'confirmed',
	'canceled',
	'confirmed',
	'declined',
	'confirmed',
	'requested'
];
const DURATIONS = [30, 45, 60, 30, 180, 45, 60].map((minutes) => minutes * MINUTE);

const INTERNAL_PART = 'Master key blank';
const ARCHIVED_PART = 'Fluorescent tube';
const PARTS: ReadonlyArray<readonly [name: string, price: number | null, madeIn: string | null]> = [
	['Hinge', 4.9, 'DE'],
	['Door closer', 89, 'SE'],
	['LED tube', 12.5, 'NL'],
	['Fuse', 0.35, 'CZ'],
	['Radiator valve', 27.95, 'IT'],
	['Tap cartridge', 18.4, 'DE'],
	['Rubber seal', null, null],
	['Wood screws', 6.2, 'AT'],
	[INTERNAL_PART, 1250, 'CH'],
	[ARCHIVED_PART, 7.8, null]
];

const SIZED_PART = 'Wood screws';
const PART_WITH_FILE = 'Radiator valve';
const [SMALL, MEDIUM, LARGE, LONG] = [
	{ id: 'small', name: '3.5 × 30 mm', price: 4.6, pack: 200 },
	{ id: 'medium', name: '4 × 40 mm', price: 11, pack: 200 },
	{ id: 'large', name: '5 × 60 mm', price: 14.9, pack: 100 },
	{ id: 'long', name: '6 × 120 mm', price: 19.5, pack: 50 }
];

type Repair = (typeof RepairRecord)['schema']['Type'];
type Part = (typeof PartRecord)['schema']['Type'];
type Location = (typeof LocationRecord)['schema']['Type'];
type Checklist = (typeof ChecklistRecord)['schema']['Type'];
type Firm = (typeof FirmRecord)['schema']['Type'];
interface Quote {
	readonly repair: string;
	readonly firm: string;
	readonly price: number;
	readonly day: string;
}

interface Account {
	readonly id: string;
	readonly name: string;
	readonly username: string;
	readonly website: string | null;
	readonly password: string | null;
	readonly recovery: string | null;
	readonly note: string | null;
	readonly createdAt: number;
	readonly changedAt: number | null;
}

export interface FixtureSet {
	readonly rooms: readonly Room[];
	readonly repairs: readonly Repair[];
	readonly parts: readonly Part[];
	readonly formerParts: readonly Part[];
	readonly locations: readonly Location[];
	readonly accounts: readonly Account[];
	readonly checklists: readonly Checklist[];
	readonly firms: readonly Firm[];
	readonly quotes: readonly Quote[];
	readonly teams: readonly Team[];
	readonly persons: readonly Person[];
	readonly bookings: readonly Booking[];
}

export type TeamBooking = Booking & { readonly teamId: string };

interface TeamFixtures extends FixtureSet {
	readonly bookings: readonly TeamBooking[];
}

class ManifestBroken extends Schema.TaggedError<ManifestBroken>()('ManifestBroken', {
	task: Schema.String,
	expected: Schema.String
}) {}

const cycle = <A>(values: readonly A[], index: number) => values.at(index % values.length) as A;

const floors = Array.from({ length: LEVELS }, (_, level) =>
	WINGS.map((wing) => `Level ${level}, wing ${wing}`)
).flat();

const ADDRESSES: ReadonlyArray<Location['address']> = [
	{
		street: 'Pier Road 4',
		line2: 'Gate B',
		postalCode: 'E16 2QU',
		city: 'London',
		country: 'GB'
	},
	{ street: 'Hafenstraße 12', line2: '', postalCode: '20457', city: 'Hamburg', country: 'DE' },
	null
];

const DETAILS: ReadonlyArray<Location['details']> = [
	[
		{ key: 'Wi-Fi', value: 'Northwharf Guest' },
		{ key: 'Lift', value: 'Up to 630 kg' },
		{ key: 'Quiet hours', value: '12:00 to 14:00' }
	],
	[{ key: 'Wi-Fi', value: 'Northwharf Guest' }],
	[]
];

const locations: readonly Location[] = PLACES.flatMap((place) =>
	ROOM_WORDS.slice(0, WINGS.length).map((word) => `${word} ${place}`)
).map((name, index) => ({
	id: String(index + 1),
	name,
	slug: name.toLowerCase().replaceAll(' ', '-'),
	floor: index === 0 ? null : cycle(floors, index * 7),
	contact:
		index % 4 === 3
			? null
			: `${cycle(PLACES, Math.floor(index / WINGS.length))
					.toLowerCase()
					.replace(' ', '.')}@northwharf.example`,
	address: cycle(ADDRESSES, index),
	details: cycle(DETAILS, index),
	doorSign: cycle(DOOR_SIGNS, index),
	oldText: cycle(OLD_TEXTS, index),
	revision: 1,
	archived: false
}));

const ACCOUNTS = [
	['Booking mailbox', 'bookings', 'mail', 'Lantern-27-gravel-Fig', '4821 7730', 'Opens at 8:00.'],
	['Parcel lockers', 'parcels', 'lockers', 'Copper-63-meadow-Jib', null, null],
	['Wi-Fi controller', 'network', 'wifi', 'Quartz-18-saddle-Elm', '9054 1186', null],
	[
		'Coffee supplier',
		'kitchen',
		'coffee',
		'Pebble-45-orchard-Yew',
		null,
		'Orders go out on Friday.'
	],
	['Printer portal', 'print', 'print', 'Walnut-72-harbor-Ivy', null, null],
	['Window cleaners', 'facade', null, null, null, 'They call before they come.'],
	['Door displays', 'displays', 'signs', 'Tide-91-bramble-Oar', null, 'Shows the next booking.']
] as const;

const accountsAt = (reference: number): readonly Account[] =>
	ACCOUNTS.map(([name, username, site, password, recovery, note], index) => ({
		id: String(index + 1),
		name,
		username: `${username}@northwharf.example`,
		website: site && `https://${site}.northwharf.example`,
		password,
		recovery,
		note,
		createdAt: reference - (32 + index) * DAY,
		changedAt: index % 2 === 0 ? reference - (6 + index) * DAY : null
	}));

const QUESTIONS: Readonly<
	Record<string, ReadonlyArray<readonly [text: string, kind: string, isLeftOpen?: true]>>
> = {
	'Room handover': [
		['Is the key back in the box?', 'yes or no'],
		['Are all windows closed?', 'yes or no'],
		['How many chairs are in the room?', 'number'],
		['What does the whiteboard look like?', 'photo', true],
		['Is something broken or missing?', 'text', true],
		['Is the heating turned down?', 'yes or no']
	],
	'Workshop handover': [
		['Is the main switch off?', 'yes or no'],
		['Which machine did you use last?', 'text'],
		['How full is the dust bag in percent?', 'number'],
		['Is the first-aid kit complete?', 'yes or no']
	],
	'Stand handover': [['Is the stand clean?', 'yes or no']]
};

const checklists = Object.entries(QUESTIONS).map(([title, questions], index) => ({
	id: String(index + 1),
	title,
	active: index < 2,
	questions: questions.map(([text, kind, isLeftOpen], at) => ({
		id: `q${at + 1}`,
		text,
		kind,
		required: !isLeftOpen
	})),
	revision: 1,
	archived: false
})) as readonly Checklist[];

const firms: readonly Firm[] = (
	[
		['Halden Heating', 'Hamburg'],
		['Brightline Electrics', 'London'],
		['Tidewater Plumbing', 'Hamburg'],
		['Oak and Angle', 'London'],
		['Keystone Locks', 'Bremen'],
		['Clearpane Glazing', 'Hamburg'],
		['Harbour Painters', 'London'],
		['Northside Floors', 'Bremen'],
		['Relay Networks', 'London'],
		['Copper Lane', 'Hamburg']
	] as const
).map(([name, city], index) => ({
	id: String(index + 1),
	name,
	city,
	contact: index % 5 === 4 ? null : `office@${name.toLowerCase().replaceAll(' ', '-')}.example`,
	revision: 1,
	archived: false
}));

const QUOTES_PER_REPAIR = [3, 1, 0, 2];

const quotesAt = (reference: number, repair: string, index: number): readonly Quote[] =>
	Array.from({ length: cycle(QUOTES_PER_REPAIR, index) }, (_, at) => ({
		repair,
		firm: cycle(firms, at === 0 ? 0 : index + 3 * at + 1).id,
		price: 45 + ((index * 37 + at * 58) % 320) + (at === 1 ? 0.5 : 0),
		day: dayOf(reference - (2 + ((index + at) % 20)) * DAY)
	})).filter(({ firm }, at, all) => all.findIndex((other) => other.firm === firm) === at);

const isForMembers = (index: number) => index % 12 !== 11;

const openingOf = (index: number) => {
	if (!isForMembers(index)) return AFTERNOON;
	return index % 12 === 8 ? DAYTIME : ALL_DAY;
};

const rooms: readonly Room[] = [
	...ROOM_WORDS.flatMap((word) => ROOM_KINDS.map((kind) => ({ word, kind }))),
	...ROOM_KINDS.slice(1).map((kind) => ({ word: ROOM_TERM, kind }))
].map(({ word, kind }, index) => ({
	id: String(index + 1),
	name: `${word} ${kind}`,
	capacity: 4 + (index % 6) * 2,
	type: ROOM_TYPES[kind],
	craft: kind === 'Workshop' ? cycle(CRAFTS, Math.floor(index / ROOM_KINDS.length)) : null,
	locationId:
		locations.find(({ name }) => name === `${word} ${cycle(PLACES, index + 1)}`)?.id ?? null,
	icom: index % 7 === 0,
	rate: index % 5 === 4 ? null : 6 + (index % 6) * 3,
	priceFactor: cycle(PRICE_FACTORS, index),
	title: { ...cycle(ROOM_TITLES, index), ...(index % 5 === 3 && { de: '' }) },
	description: cycle(ROOM_DESCRIPTIONS, index),
	equipment: cycle(ROOM_EQUIPMENT, index),
	notes: cycle(ROOM_NOTES, index),
	bookable: isForMembers(index),
	shortestBooking: cycle(SHORTEST, index),
	longestBooking: cycle(LONGEST, index),
	slot: SLOT,
	notice: cycle(NOTICES, index),
	pause: cycle(PAUSES, index),
	...openingOf(index),
	needsConfirmation: index % 3 === 0,
	confirmFrom: index % 6 === 0 ? 14 : null,
	status: 'open'
}));

const VIEWS: Readonly<Record<string, ReadonlyArray<readonly [name: string, description: string]>>> =
	{
		'Door closer': [
			['front', 'The door closer from the front'],
			['arm', 'The arm, folded out'],
			['door', 'The door closer at the top of a door'],
			['box', '']
		]
	};

const parts: readonly Part[] = PARTS.map(([name, price, madeIn], index) => {
	const archived = name === ARCHIVED_PART;
	const isSized = name === SIZED_PART;
	const id = String(index + 1);
	const pictured = pictureOf(name);
	return {
		id,
		name,
		price,
		madeIn,
		photo: pictured
			? {
					key: `Part/${id}/photo`,
					name: `${name}.jpg`,
					type: 'image/jpeg',
					size: pictured.whole.length
				}
			: null,
		shopPage: madeIn && `https://parts.example/${name.toLowerCase().replaceAll(' ', '-')}`,
		dataSheet:
			name === PART_WITH_FILE
				? {
						key: `Part/${id}/data-sheet`,
						name: 'Radiator valve, data sheet.pdf',
						type: 'application/pdf',
						size: dataSheet.length
					}
				: null,
		sizes: isSized ? [LONG, LARGE, { ...MEDIUM, price: 12 }] : [],
		pictures: (VIEWS[name] ?? []).map(([view, description]) => ({
			id: view,
			photo: {
				key: `Part/${id}/${view}`,
				name: `${name}, ${view}.jpg`,
				type: 'image/jpeg',
				size: pictureOf(`${name}, ${view}`)?.whole.length ?? 0
			},
			description
		})),
		internal: name === INTERNAL_PART,
		revision: archived || isSized ? 2 : 1,
		archived
	};
});

const formerParts = parts
	.filter(({ sizes }) => sizes.length > 0)
	.map((part): Part => ({ ...part, sizes: [SMALL, MEDIUM, LARGE], revision: 1 }));

const REPAIR_PARTS = [
	['Hinge', 'Wood screws'],
	['Fuse', 'LED tube'],
	['Radiator valve'],
	[],
	['Door closer', 'Hinge', INTERNAL_PART],
	['Fluorescent tube', 'Fuse'],
	['Tap cartridge', 'Rubber seal', 'Wood screws']
].map((names) => names.map((name) => parts.find((part) => part.name === name)?.id ?? ''));

const ROOMS_WITH_REPAIRS = 31;

const repairAt = (reference: number, index: number): Repair => {
	const room = cycle(rooms, ((index * 4) % rooms.length) % ROOMS_WITH_REPAIRS);
	const archived = index % 15 === 14;
	return {
		id: String(index + 1),
		title: cycle(REPAIRS, index),
		roomId: room.id,
		description: cycle(REPAIR_NOTES, index),
		cost: index % 4 === 3 ? null : 20 * (1 + (index % 6)),
		due: index % 10 === 9 ? null : dueAt(reference, index),
		affects: cycle(AFFECTED, index),
		trades: cycle(TRADES, index),
		partIds: cycle(REPAIR_PARTS, index),
		tags: index % 6 === 5 ? INTERNAL_TAGS : cycle(REPAIR_TAGS, index),
		internal: index % 6 === 5,
		revision: archived ? 2 : 1,
		archived
	};
};

const frequentPersons = persons.filter(({ id }) => id !== RARE_PERSON);
const officePersons = persons.filter(({ role }) => role === 'office');

type Period = Pick<Booking, 'start' | 'end'>;

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const takesMember = (room: Room, { start, end }: Period) => {
	const from = (start % DAY) / MINUTE;
	const length = (end - start) / MINUTE;
	return (
		room.bookable &&
		room.shortestBooking <= length &&
		length <= room.longestBooking &&
		from % room.slot === 0 &&
		length % room.slot === 0 &&
		(room.opensAt === null || minuteOf(room.opensAt) <= from) &&
		(room.closesAt === null || from + length <= minuteOf(room.closesAt))
	);
};

const bookingAt = (reference: number, index: number, count: number): TeamBooking => {
	const offset = index - Math.floor(count / 2);
	const id = String(index + 1);
	const start = reference + offset * HOUR - 15 * MINUTE;
	const end = start + cycle(DURATIONS, offset);
	const status = cycle(STATUSES, offset);
	const room = cycle(rooms, index);
	const asked = RARE_BOOKINGS.includes(index)
		? cycle(persons, Number(RARE_PERSON) - 1)
		: cycle(frequentPersons, index);
	const isTaken = asked.role !== 'member' || takesMember(room, { start, end });
	const person = isTaken ? asked : cycle(officePersons, index);
	return {
		id,
		code: `BK-${id}`,
		roomId: room.id,
		personId: person.id,
		teamId: cycle(person.teamIds, index),
		reason: cycle(REASONS, index),
		status,
		start,
		end,
		revision: REVISIONS[status]
	};
};

const ids = (records: ReadonlyArray<{ readonly id: string }>) => records.map(({ id }) => id);

const manifestOf = Effect.fn(function* (reference: number, set: FixtureSet) {
	const broken = (task: string, expected: string) => new ManifestBroken({ task, expected });
	const byStart = set.bookings.toSorted((a, b) => a.start - b.start);
	const confirmed = byStart.filter(({ status }) => status === 'confirmed');
	const byName = set.rooms.toSorted((a, b) => (a.name < b.name ? -1 : 1));
	if (new Set(byStart.map(({ start }) => start)).size !== byStart.length)
		return yield* broken('set', 'distinct start times');
	const roleIn = new Map(set.persons.map(({ id, role }) => [id, role]));
	const roomIn = new Map(set.rooms.map((room) => [room.id, room]));
	const isAllowed = (booking: Booking) => {
		const room = roomIn.get(booking.roomId);
		return room && (roleIn.get(booking.personId) !== 'member' || takesMember(room, booking));
	};
	if (!byStart.every(isAllowed))
		return yield* broken('set', 'bookings of members within the rules of their rooms');

	const [running, ...alsoRunning] = confirmed.filter(
		({ start, end }) => start < reference && reference < end
	);
	if (!running || alsoRunning.length > 0)
		return yield* broken('set', 'one confirmed booking across the reference instant');

	const pages = [0, 1, 2, 3, 4, 5].map((page) =>
		ids(byStart.slice(page * PAGE, (page + 1) * PAGE))
	);
	if (pages.at(-1)?.length !== PAGE) return yield* broken('B2', 'six full pages of bookings');

	const hitIds = (records: ReadonlyArray<Room | Person | Team>) =>
		new Set(ids(records.filter(({ name }) => name.includes(BOOKING_TERM))));
	const [hitRooms, hitPersons, hitTeams] = [set.rooms, set.persons, set.teams].map(hitIds);
	const hits = byStart.filter(
		({ roomId, personId, teamId }) =>
			hitRooms?.has(roomId) || hitPersons?.has(personId) || (teamId && hitTeams?.has(teamId))
	);
	if (hits.length !== 3) return yield* broken('B3', '3 bookings for the search term');

	const [opened, changed] = confirmed.filter(({ id }) => pages[0]?.includes(id));
	if (!opened || !changed) return yield* broken('B6', 'two confirmed bookings on the first page');
	const laterEnd = changed.end + HOUR;
	const blocked = byStart.some(
		(other) =>
			other.id !== changed.id &&
			other.roomId === changed.roomId &&
			occupies(other) &&
			other.start < laterEnd &&
			changed.start < other.end
	);
	if (blocked) return yield* broken('B6', 'free time after the booking');

	const occupant = confirmed.find(({ start }) => start > reference + 24 * HOUR);
	if (!occupant) return yield* broken('B7', 'a confirmed booking after the reference instant');
	const teamsOf = (person: string) => set.persons.find(({ id }) => id === person)?.teamIds ?? [];
	if (teamsOf(ONE_TEAM).length !== 1 || teamsOf(THREE_TEAMS).length !== 3)
		return yield* broken('B7', 'person 1 in 1 team and person 2 in 3 teams');

	if (confirmed.length <= PAGE) return yield* broken('B8', 'more than one page of the status');

	const lanterns = byName.filter(({ name }) => name.includes(ROOM_TERM));
	if (lanterns.length !== 3) return yield* broken('R3', '3 rooms for the search term');
	const [room] = byName;
	const roomBookings = byStart.filter(({ roomId }) => roomId === room?.id).slice(0, PAGE);
	if (!room || roomBookings.length !== PAGE)
		return yield* broken('R4', 'a full page of bookings of the room');

	const placesByName = set.locations.toSorted((a, b) => (a.name < b.name ? -1 : 1));
	const placesByFloor = set.locations.toSorted((a, b) =>
		(a.floor ?? AFTER_ALL) < (b.floor ?? AFTER_ALL) ? -1 : 1
	);
	const [place] = placesByName;
	if (!place || place.name <= NEW_LOCATION.name)
		return yield* broken('L4', 'a new name before every other one');

	return {
		reference,
		runningBookingId: running.id,
		B1: { bookingIds: pages[0] },
		B2: { pages: pages.slice(1) },
		B3: { term: BOOKING_TERM, bookingIds: ids(hits) },
		B4: { bookingId: byStart.at(-1)?.id },
		B5: { bookingId: opened.id, code: opened.code, roomId: opened.roomId },
		B6: { bookingId: changed.id, end: laterEnd },
		B7: {
			roomId: occupant.roomId,
			start: occupant.start,
			end: occupant.end,
			personId: THREE_TEAMS,
			teamIds: teamsOf(THREE_TEAMS)
		},
		B8: { status: 'confirmed', bookingIds: ids(confirmed.slice(0, PAGE)) },
		R1: { roomIds: ids(byName.slice(0, PAGE)) },
		R2: { roomIds: ids(byName.slice(PAGE)) },
		R3: { term: ROOM_TERM, roomIds: ids(lanterns) },
		R4: { roomId: room.id, name: room.name, bookingIds: ids(roomBookings) },
		R5: { roomId: room.id, capacity: room.capacity + 2 },
		R6: { roomId: room.id },
		L1: { locationIds: ids(placesByName.slice(0, PAGE)) },
		L2: { locationIds: ids(placesByFloor.slice(0, PAGE)) },
		L3: { floor: NEW_LOCATION.floor },
		L4: NEW_LOCATION,
		L5: { locationId: place.id, floor: NEW_LOCATION.floor }
	};
});

export const generateFixtures = Effect.fn(function* (reference: number, bookingCount: number) {
	const repairs = Array.from({ length: 90 }, (_, index) => repairAt(reference, index));
	const set: TeamFixtures = {
		rooms,
		repairs,
		parts,
		formerParts,
		locations,
		accounts: accountsAt(reference),
		checklists,
		firms,
		quotes: repairs.flatMap(({ id }, index) => quotesAt(reference, id, index)),
		teams,
		persons,
		bookings: Array.from({ length: bookingCount }, (_, index) =>
			bookingAt(reference, index, bookingCount)
		)
	};
	return { set, manifest: yield* manifestOf(reference, set) };
});

export const threeBookings = (set: FixtureSet): FixtureSet => ({
	...set,
	bookings: set.bookings.slice(0, 3)
});

export const SET_NAMES = ['few', 'S', 'L'] as const;

export const generateSet = (name: (typeof SET_NAMES)[number], reference: number) =>
	Effect.map(generateFixtures(reference, name === 'L' ? 37_000 : 1000), ({ set }) =>
		name === 'few' ? { ...threeBookings(set), repairs: set.repairs.slice(0, 3) } : set
	);
