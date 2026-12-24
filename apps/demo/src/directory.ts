import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';

export const Room = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	capacity: Schema.Int,
	icom: Schema.Boolean
});
export type Room = typeof Room.Type;

export const Team = Schema.Struct({ id: Schema.String, name: Schema.String });
export type Team = typeof Team.Type;

const Role = Schema.Literals(['office', 'member']);

export const Person = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Role,
	teamIds: Schema.Array(Schema.String)
});
export type Person = typeof Person.Type;

export class RoomAdded extends Domain.Event('RoomAdded', { room: Room }) {}
export class TeamAdded extends Domain.Event('TeamAdded', { team: Team }) {}
export class PersonAdded extends Domain.Event('PersonAdded', { person: Person }) {}

export class RoomRecord extends Domain.Aggregate('Room', {
	id: Schema.String,
	state: Schema.NullOr(Room),
	initial: null,
	events: [RoomAdded],
	evolve: { RoomAdded: (_, { room }) => room }
}) {}

export class TeamRecord extends Domain.Aggregate('Team', {
	id: Schema.String,
	state: Schema.NullOr(Team),
	initial: null,
	events: [TeamAdded],
	evolve: { TeamAdded: (_, { team }) => team }
}) {}

export class PersonRecord extends Domain.Aggregate('Person', {
	id: Schema.String,
	state: Schema.NullOr(Person),
	initial: null,
	events: [PersonAdded],
	evolve: { PersonAdded: (_, { person }) => person }
}) {}
