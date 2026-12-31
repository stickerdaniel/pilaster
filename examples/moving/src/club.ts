import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { recordsOf } from 'pilaster/domain';
import { CurrentPerson, SignedIn } from './session.ts';

const Records = recordsOf({
	session: SignedIn,
	person: CurrentPerson,
	holds: () => () => true
});

const Team = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	leadId: Schema.NullOr(
		Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => MemberRecord.schema))
	).annotate({ title: 'Lead' })
});

const Member = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty({ message: 'Enter a name.' })),
	teamId: Schema.String.pipe(Admin.refersTo(() => TeamRecord.schema)).annotate({ title: 'Team' }),
	badge: Schema.NullOr(Admin.Attachment({ accept: ['image/svg+xml'], most: '100 kB' }))
});

export class TeamRecord extends Records.Aggregate('Team', {
	schema: Team,
	right: SignedIn,
	ordered: true
}) {}

export class MemberRecord extends Records.Aggregate('Member', {
	schema: Member,
	right: SignedIn
}) {}

class Teams extends Records.Resource('Teams', {
	from: TeamRecord,
	right: SignedIn,
	title: 'name'
}) {}

class Members extends Records.Resource('Members', {
	from: MemberRecord,
	right: SignedIn,
	title: 'name',
	search: ['name'],
	filters: ['teamId'],
	sorts: ['id', 'name']
}) {}

export const resources = Records.all(Teams, Members);
export class Club extends Domain.Model('Club', resources) {}
export class ClubApi extends Domain.Api('ClubApi', { model: Club }) {}
