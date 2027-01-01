import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { connect } from './index.ts';
import { MayBorrow, Records, SignedIn } from './testing/workshop.ts';

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
class TeamRecord extends Records.Aggregate('Team', { schema: Named, right: MayBorrow }) {}
class PersonRecord extends Records.Aggregate('Person', { schema: Named, right: MayBorrow }) {}
class Teams extends Records.Resource('Teams', {
	from: TeamRecord,
	right: SignedIn,
	title: 'name'
}) {}
class People extends Records.Resource('People', {
	from: PersonRecord,
	right: SignedIn,
	title: 'name'
}) {}
const team = Schema.String.pipe(Admin.refersTo(() => TeamRecord.schema));
const person = Schema.String.pipe(Admin.refersTo(() => PersonRecord.schema));
const Membership = Schema.Struct({ team, person, role: Schema.String });
class MemberRecord extends Records.Link('Member', {
	schema: Membership,
	between: ['team', 'person'],
	right: SignedIn
}) {}
class Members extends Records.Resource('Members', { from: MemberRecord, right: SignedIn }) {}

test('a saved link is told with the ID of its record on each side', () => {
	const create = Members.create as unknown as Admin.AnyAction;
	expect(create.saves?.({ ids: ['red%3A1:ada', 'red%3A1:ben'] } as never, {} as never)).toEqual({
		id: 'red%3A1:ada',
		team: 'red:1',
		person: 'ada'
	});
});

describe('a link that cannot work is refused where it is declared', () => {
	const right = SignedIn;

	test('between a field that refers to no record', () => {
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Member', { schema: Membership, between: ['team', 'role'], right })
		).toThrow('Member is between role, which does not always refer to one record');
	});

	test('between a field that can be empty, and one that holds several', () => {
		const schema = Schema.Struct({ team: Schema.NullOr(team), person: Schema.Array(person) });
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Member', { schema, between: ['team', 'person'], right })
		).toThrow('Member is between team');
		const several = Schema.Struct({ team, person: Schema.Array(person) });
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Member', { schema: several, between: ['team', 'person'], right })
		).toThrow('Member is between person');
	});

	test('between the same field twice', () => {
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Member', { schema: Membership, between: ['team', 'team'], right })
		).toThrow('A link is between two fields, and both are team');
	});

	test('with an id of its own', () => {
		const schema = Schema.Struct({ id: Schema.String, team, person });
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Member', { schema, between: ['team', 'person'], right })
		).toThrow('leave the field id out of its schema');
	});

	test('with a field that has the name of an input', () => {
		const schema = Schema.Struct({ team, person, chosen: Schema.Boolean });
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Member', { schema, between: ['team', 'person'], right })
		).toThrow('The name chosen already has a meaning');
	});

	test('with a field that holds more than a table can keep', () => {
		const schema = Schema.Struct({ team, person, desk: Schema.Struct({ floor: Schema.Number }) });
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Member', { schema, between: ['team', 'person'], right })
		).toThrow('The field desk holds more than Records.Aggregate can keep');
	});

	test('with a file', () => {
		const schema = Schema.Struct({
			team,
			person,
			badge: Schema.NullOr(Admin.Picture({ most: 1000 }))
		});
		expect(() => Records.Link('Member', { schema, between: ['team', 'person'], right })).toThrow(
			'The field badge of Member holds a file'
		);
	});

	test('with an access rule on a record that its id names', () => {
		expect(() =>
			Records.Link('Member', {
				schema: Membership,
				between: ['team', 'person'],
				right,
				// @ts-expect-error The types refuse it too
				access: { person: { hidden: () => true } }
			})
		).toThrow('an access rule on person of Member would hide nothing');
	});

	test('with a copy of a pair that is linked already', () => {
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Resource('Members', { from: MemberRecord, right, copies: true })
		).toThrow('Members has copies, and its records are links');
	});
});

test('a field that refers to a link stops the start', () => {
	const Badge = Schema.Struct({
		id: Schema.String,
		member: Schema.String.pipe(Admin.refersTo(() => MemberRecord.schema))
	});
	class BadgeRecord extends Records.Aggregate('Badge', {
		schema: Badge,
		right: MayBorrow
	}) {}
	const start = () => {
		class Badges extends Records.Resource('Badges', {
			from: BadgeRecord,
			right: SignedIn,
			title: 'id'
		}) {}
		const resources = Records.all(Teams, People, Members, Badges);
		class Club extends Domain.Model('Club', resources) {}
		return connect(class extends Domain.Api('ClubApi', { model: Club }) {});
	};
	expect(start).toThrow('refers to Members, which shows links');
});

test('a panel serves the commands of a link', () => {
	class Club extends Domain.Model('Club', Records.all(Teams, People, Members)) {}
	class ClubApi extends Domain.Api('ClubApi', { model: Club }) {}
	class ClubPanel extends Admin.Panel('ClubPanel', {
		serves: ClubApi,
		resources: [Teams, People, Members]
	}) {}
	expect(ClubPanel.resources).toEqual([Teams, People, Members]);
});

test('a model without the lists or the rewrite of its links does not start', () => {
	const resources = Records.all(Teams, People, Members);
	const connectWith = (changed: Readonly<Record<string, readonly unknown[]>>) => () =>
		connect(
			class extends Domain.Api('ClubApi', {
				model: Domain.Model('Club', { ...resources, ...changed } as unknown as typeof resources)
			}) {}
		);
	const aggregates = resources.aggregates.filter(
		({ aggregateName }) => aggregateName !== 'MemberEnd'
	);
	const rewrites = resources.rewrites.filter(({ rewriteName }) => rewriteName !== 'EraseMember');
	expect(connectWith({})).not.toThrow();
	expect(connectWith({ aggregates })).toThrow(/lacks MemberEnd.*aggregates: \[\.\.\.resources/);
	expect(connectWith({ rewrites })).toThrow(/lacks EraseMember/);
});
