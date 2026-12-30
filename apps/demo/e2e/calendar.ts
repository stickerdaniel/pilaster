import type { Page } from '@playwright/test';
import type { FixtureSet, TeamBooking } from '../src/fixtures.ts';
import { set, test as base, type Start } from './demo.ts';

const HOUR = 3_600_000;
const BERLIN = 1;

export const NOW = Date.UTC(2026, 11, 28, 12, 40);
export const hourOn = (day: number, hour: number) =>
	Date.UTC(2026, 11, 28 + day) + (hour - BERLIN) * HOUR;

const ROOMS = [
	['Kiln Hall', 60],
	['Harbor Room', 12],
	['Loft', 20],
	['Workshop', 10],
	['Studio', 6],
	['Quiet Room', 4]
] as const;
const [KILN, HARBOR, LOFT, WORKSHOP, STUDIO, QUIET] = ['1', '2', '3', '4', '5', '6'] as const;

type Drawn = readonly [
	day: number,
	start: number,
	end: number,
	room: string,
	reason: string,
	status?: 'requested'
];
const WEEK: readonly Drawn[] = [
	[0, 9, 9.25, STUDIO, 'Stand-up'],
	[0, 9.5, 11, HARBOR, 'Week planning'],
	[0, 10, 12, QUIET, 'Interviews'],
	[0, 11, 12, KILN, 'Team lunch'],
	[0, 12, 14.5, LOFT, 'Client visit'],
	[0, 14, 15, HARBOR, 'Budget review'],
	[0, 15, 15.5, QUIET, 'One-to-one'],
	[0, 15.5, 17, WORKSHOP, 'Print test'],
	[0, 16, 17.5, STUDIO, 'Podcast'],
	[0, 17.5, 19, KILN, 'Evening talk', 'requested'],
	[1, 9, 9.25, STUDIO, 'Stand-up'],
	[1, 10, 11.5, HARBOR, 'Design review'],
	[1, 10, 11, QUIET, 'Sales call'],
	[1, 10, 12, WORKSHOP, 'Tool training'],
	[1, 13, 14.5, STUDIO, 'Press photos'],
	[1, 15, 17, KILN, 'Board meeting'],
	[1, 18.5, 20, LOFT, 'Choir'],
	[2, 9, 9.25, STUDIO, 'Stand-up'],
	[2, 9.5, 10.5, HARBOR, 'Supplier talk'],
	[2, 11, 13, QUIET, 'Interviews'],
	[2, 16, 17.5, KILN, 'Product demo', 'requested'],
	[2, 18, 19.5, WORKSHOP, 'Laser cutting'],
	[3, 9, 9.25, STUDIO, 'Stand-up'],
	[3, 10, 12, LOFT, 'Year-end review'],
	[3, 10.5, 11.5, WORKSHOP, 'Safety check'],
	[3, 15, 18, KILN, 'Party set-up'],
	[3, 20, 25.5, KILN, "New Year's Eve party"],
	[4, 11, 13, KILN, 'Clean-up'],
	[4, 14, 16, STUDIO, 'Photo edit'],
	[5, 0, 48, WORKSHOP, 'Stocktaking'],
	[5, 10, 12.5, LOFT, 'Drawing class'],
	[5, 13, 16, KILN, 'Repair cafe'],
	[6, 10, 11, LOFT, 'Yoga'],
	[6, 17, 19.5, KILN, 'Film night', 'requested']
];
const USUAL: Readonly<Record<number, ReadonlyArray<readonly [number, string, string]>>> = {
	1: [
		[9, STUDIO, 'Stand-up'],
		[10, HARBOR, 'Week planning'],
		[14, QUIET, 'Interviews'],
		[16, LOFT, 'Client visit'],
		[18, KILN, 'Evening talk']
	],
	2: [
		[9, STUDIO, 'Stand-up'],
		[10, WORKSHOP, 'Tool training'],
		[15, KILN, 'Board meeting'],
		[18.5, LOFT, 'Choir']
	],
	3: [
		[9, STUDIO, 'Stand-up'],
		[11, QUIET, 'Interviews'],
		[13.5, WORKSHOP, 'Laser cutting']
	],
	4: [
		[9, STUDIO, 'Stand-up'],
		[10, LOFT, 'Design review'],
		[13, HARBOR, 'Sales call'],
		[16, KILN, 'Product demo'],
		[17, STUDIO, 'Podcast'],
		[19, LOFT, 'Life drawing']
	],
	5: [
		[9, STUDIO, 'Stand-up'],
		[12, KILN, 'Team lunch']
	],
	6: [[10, LOFT, 'Drawing class']],
	0: [[10, LOFT, 'Yoga']]
};
const before = Array.from({ length: 28 }, (_, index) => index - 28).flatMap((day) =>
	day >= -4 && day <= -2
		? []
		: (USUAL[new Date(hourOn(day, 12)).getUTCDay()] ?? []).map(([hour, room, reason]): Drawn => [
				day,
				hour,
				hour + 1,
				room,
				reason
			])
);

const [template] = set.bookings as readonly [TeamBooking];

export const bookedSet = (
	places: ReadonlyArray<Partial<TeamBooking> & Pick<TeamBooking, 'id' | 'start' | 'end'>>,
	rooms: FixtureSet['rooms'] = set.rooms
): FixtureSet => ({
	...set,
	rooms,
	bookings: places
		.map((place) => ({
			...template,
			code: `BK-${place.id.padStart(4, '0')}`,
			status: 'confirmed' as const,
			revision: 1,
			...place
		}))
		.toSorted((a, b) => a.start - b.start)
});

export const drawnRooms = set.rooms.flatMap((room, index) => {
	const [name, capacity] = ROOMS[index] ?? [];
	return name && capacity ? [{ ...room, name, capacity, bookable: true }] : [];
});

export const drawnWeek = bookedSet(
	[...before, ...WEEK].map(
		([day, start, end, roomId, reason, status = 'confirmed' as const], index) => ({
			id: String(index + 1),
			start: hourOn(day, start),
			end: hourOn(day, end),
			roomId,
			reason,
			status,
			teamId: set.teams[index % 6]?.id ?? template.teamId
		})
	),
	drawnRooms
);

export const CALENDAR = '/bookings/calendar';
export const atNow = (page: Page) => page.clock.setFixedTime(NOW);
export const fromNow = (page: Page) => page.clock.install({ time: NOW });
export const block = (page: Page, name: string | RegExp) =>
	page.locator('[data-slot=calendar-entry]').and(page.getByRole('button', { name }));

export const test = base.extend<{ start: Start }>({
	start: ({ start }, use) => use((bookings, now = NOW) => start(bookings, now))
});
