import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { Right } from '#repo/core';
import { Person } from './directory.ts';

export const SESSION = 'session';

const Current = Schema.Struct(Struct.pick(Person.fields, ['id', 'name', 'role', 'teamIds']));
type Current = typeof Current.Type;

export class CurrentPerson extends Domain.RequestContext<CurrentPerson>()(
	'Demo/CurrentPerson',
	Current
) {}

export class SessionEnded extends Schema.TaggedError<SessionEnded>()('SessionEnded', {}) {}

export class ActingPerson extends RpcMiddleware.Service<
	ActingPerson,
	{ provides: CurrentPerson }
>()('Demo/ActingPerson', { error: SessionEnded, requiredForClient: true }) {}

export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}

export class MayCreate extends RpcMiddleware.Service<MayCreate, { requires: CurrentPerson }>()(
	'Demo/MayCreate',
	{ error: NotAllowed }
) {}

export class MayListBookings extends RpcMiddleware.Service<
	MayListBookings,
	{ requires: CurrentPerson }
>()('Demo/MayListBookings', { error: NotAllowed }) {}

export class MayChangeBookings extends RpcMiddleware.Service<
	MayChangeBookings,
	{ requires: CurrentPerson }
>()('Demo/MayChangeBookings', { error: NotAllowed }) {}

export class MayManageBookings extends RpcMiddleware.Service<
	MayManageBookings,
	{ requires: CurrentPerson }
>()('Demo/MayManageBookings', { error: NotAllowed }) {}

export class MayOpenRooms extends RpcMiddleware.Service<
	MayOpenRooms,
	{ requires: CurrentPerson }
>()('Demo/MayOpenRooms', { error: NotAllowed }) {}

export class MayChangeRooms extends RpcMiddleware.Service<
	MayChangeRooms,
	{ requires: CurrentPerson }
>()('Demo/MayChangeRooms', { error: NotAllowed }) {}

const RIGHTS: Readonly<Record<Current['role'], readonly Right[]>> = {
	office: [
		ActingPerson,
		MayListBookings,
		MayCreate,
		MayChangeBookings,
		MayManageBookings,
		MayOpenRooms,
		MayChangeRooms
	],
	reception: [ActingPerson, MayListBookings, MayCreate, MayOpenRooms],
	member: [ActingPerson, MayListBookings, MayChangeBookings],
	porter: [ActingPerson],
	caretaker: [ActingPerson, MayOpenRooms]
};

export const holds = (person: Current) => (right: Right) => RIGHTS[person.role].includes(right);

interface Seen {
	readonly personId: string;
	readonly roomId: string;
}

export const sees = (
	{ id, role }: Current,
	booking: Seen | null,
	withIntercom: ReadonlySet<string> = new Set()
) => {
	if (role === 'porter') return booking !== null && withIntercom.has(booking.roomId);
	if (role === 'caretaker') return false;
	return role !== 'member' || booking?.personId === id;
};

export const booksFor = ({ role, teamIds }: Current, teamId: string) =>
	role !== 'member' || teamIds.includes(teamId);

export const acting = Effect.map(CurrentPerson, ({ id, name }) => ({ id, name }));

export const tokenOf = (personId: string, id: string) => `${personId}:${id}`;

export const carry = (token: Effect.Effect<string>) =>
	RpcMiddleware.layerClient(ActingPerson, ({ request, next }) =>
		Effect.flatMap(token, (token) =>
			next({ ...request, headers: Headers.set(request.headers, SESSION, token) })
		)
	);

export const actAs = (personId: string) => carry(Effect.succeed(tokenOf(personId, 'script')));
