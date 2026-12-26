import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { acting, ActingPerson, MayListBookings, MayOpenRooms } from './acting.ts';
import { Actor } from './directory.ts';
import { RoomMissing, RoomRecord } from './room.ts';

const WEBSITE = 'https://northwharf.example';
export const websiteOf = (path: string) => `${WEBSITE}/${path}`;

const EVERY_ROOM = 'every';
export const linksOfRoom = (roomId: string) => `room-${roomId}`;

const KeyHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export class CalendarLinkMade extends Domain.Event('CalendarLinkMade', {
	keyHash: KeyHash,
	by: Actor
}) {}

const guards = { middleware: [ActingPerson, MayOpenRooms, MayListBookings] as const };

export class LinkEveryRoom extends Domain.Command('LinkEveryRoom', {
	...guards,
	input: { keyHash: KeyHash },
	events: [CalendarLinkMade],
	reply: { feed: Schema.String }
}) {}

export class LinkRoom extends Domain.Command('LinkRoom', {
	...guards,
	input: { roomId: Schema.String, keyHash: KeyHash },
	events: [CalendarLinkMade],
	rejects: [RoomMissing],
	reply: { feed: Schema.String }
}) {}

const made = (keyHash: string) => Effect.map(acting, (by) => new CalendarLinkMade({ keyHash, by }));

export class CalendarLinks extends Domain.Aggregate('CalendarLinks', {
	id: Schema.String,
	state: Schema.Array(KeyHash),
	initial: [],
	commands: [LinkEveryRoom],
	events: [CalendarLinkMade],
	keyOf: () => EVERY_ROOM,
	decide: {
		LinkEveryRoom: (_, { keyHash }) => Effect.map(made(keyHash), (event) => [event])
	},
	evolve: { CalendarLinkMade: (hashes, { keyHash }) => [...hashes, keyHash] },
	reply: { LinkEveryRoom: () => ({ feed: websiteOf('calendar/all') }) }
}) {}

export class RoomLink extends Domain.Decision(LinkRoom, {
	reads: { room: RoomRecord, links: CalendarLinks },
	keyOf: ({ roomId }) => ({ room: roomId, links: linksOfRoom(roomId) }),
	decide: Effect.fn(function* ({ room, links }, { keyHash }) {
		if (!room.state) return yield* new RoomMissing();
		return [links.record(yield* made(keyHash))];
	}),
	reply: () => ({ feed: websiteOf('calendar/rooms') })
}) {}
