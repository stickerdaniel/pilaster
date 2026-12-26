import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';

const Languages = Admin.Languages({ en: 'English', de: 'German' });

const Title = Schema.String.check(Schema.isMaxLength(60));
const Description = Schema.String.check(Schema.isMaxLength(2000)).annotate({
	admin: { kind: 'markdown' }
});

const RoomStatus = Schema.Literals(['open', 'closed']);

const between = (minimum: number, maximum: number) =>
	Schema.Int.check(
		Schema.isBetween(
			{ minimum, maximum },
			{ message: `Enter a whole number from ${minimum} to ${maximum}.` }
		)
	);

export const Room = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isMaxLength(60)),
	capacity: between(1, 500),
	icom: Schema.Boolean.annotate({ title: 'Intercom' }),
	rate: Schema.NullOr(between(0, 1000)).annotate({
		title: 'Coins per hour',
		admin: { help: 'Leave empty when the room is free.' }
	}),
	title: Languages.text(Title, { en: Title.check(Schema.isTrimmed(), Schema.isNonEmpty()) }),
	description: Languages.text(Description),
	notes: Schema.String.check(Schema.isMaxLength(1000)).annotate({ admin: { kind: 'longText' } }),
	status: RoomStatus.annotate({ admin: { as: 'badge', variants: { open: 'success' } } })
});
export type Room = typeof Room.Type;

export const Team = Schema.Struct({ id: Schema.String, name: Schema.String });
export type Team = typeof Team.Type;

const Role = Schema.Literals(['office', 'reception', 'member', 'porter']);

export const Person = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Role,
	teamIds: Schema.Array(Schema.String)
});
export type Person = typeof Person.Type;

export const Actor = Schema.Struct({ id: Schema.String, name: Schema.String });

const room = { room: Room, by: Actor };
export class RoomAdded extends Domain.Event('RoomAdded', room) {}
export class RoomChanged extends Domain.Event('RoomChanged', room) {}
export class RoomClosed extends Domain.Event('RoomClosed', room) {}
export class TeamAdded extends Domain.Event('TeamAdded', { team: Team }) {}
export class PersonAdded extends Domain.Event('PersonAdded', { person: Person }) {}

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
