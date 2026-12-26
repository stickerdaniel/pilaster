import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';

export const Team = Schema.Struct({ id: Schema.String, name: Schema.String });
export type Team = typeof Team.Type;

const Role = Schema.Literals(['office', 'reception', 'member', 'porter', 'caretaker']);

export const Person = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Role,
	teamIds: Schema.Array(Schema.String)
});
export type Person = typeof Person.Type;

export const Actor = Schema.Struct({ id: Schema.String, name: Schema.String });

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
