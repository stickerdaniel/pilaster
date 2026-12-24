import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { Right } from '#repo/core';
import { Person } from './directory.ts';

export const SESSION = 'session';

const Current = Schema.Struct(Struct.pick(Person.fields, ['id', 'name', 'role']));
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

export class MayOpenRooms extends RpcMiddleware.Service<
	MayOpenRooms,
	{ requires: CurrentPerson }
>()('Demo/MayOpenRooms', { error: NotAllowed }) {}

export class MayChangeRooms extends RpcMiddleware.Service<
	MayChangeRooms,
	{ requires: CurrentPerson }
>()('Demo/MayChangeRooms', { error: NotAllowed }) {}

const RIGHTS: Readonly<Record<Current['role'], readonly Right[]>> = {
	office: [ActingPerson, MayCreate, MayOpenRooms, MayChangeRooms],
	reception: [ActingPerson, MayCreate, MayOpenRooms],
	member: [ActingPerson]
};

export const holds = (person: Current) => (right: Right) => RIGHTS[person.role].includes(right);

export const sees = (person: Current, booking: { readonly personId: string } | null) =>
	person.role !== 'member' || booking?.personId === person.id;

export const acting = Effect.map(CurrentPerson, ({ id, name }) => ({ id, name }));

export const tokenOf = (personId: string, id: string) => `${personId}:${id}`;

export const carry = (token: Effect.Effect<string>) =>
	RpcMiddleware.layerClient(ActingPerson, ({ request, next }) =>
		Effect.flatMap(token, (token) =>
			next({ ...request, headers: Headers.set(request.headers, SESSION, token) })
		)
	);

export const actAs = (personId: string) => carry(Effect.succeed(tokenOf(personId, 'script')));
