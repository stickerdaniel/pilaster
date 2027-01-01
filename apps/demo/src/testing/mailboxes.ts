import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { plainSecret } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { SecretKeys } from '../../../../packages/source-domain/src/secret-service.ts';
import {
	ActingPerson,
	carry,
	CurrentPerson,
	holds,
	MayChangeRooms,
	MayOpenRooms
} from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { button, visit } from './app.ts';
import { besideThePage } from './beside-the-page.ts';
import { within } from './forms.ts';
import { withRows } from './rows.ts';

const OFFICE = '1';
export const RECEPTION = '10';

const Mailbox = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	password: Admin.Secret(Schema.String.check(Schema.isMinLength(8))),
	recovery: Schema.NullOr(Admin.Secret(Schema.String.annotate({ title: 'Recovery code' }))),
	door: Admin.Choice({ key: 'Key', code: 'Code' }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed('key' as const))
	),
	doorCode: Schema.NullOr(Admin.Secret(Schema.String)).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	)
});

class PasswordSet extends Domain.Event('MailboxPasswordSet', snapshotOf(Mailbox)) {}
class SetPassword extends Domain.Command('SetPassword', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String, password: Mailbox.fields.password },
	events: [PasswordSet],
	rejects: [RecordMissing, RecordArchived, RecordUnfit, FieldClosed]
}) {}

class MailboxRecord extends Records.Aggregate('Mailbox', {
	schema: Mailbox,
	right: MayOpenRooms,
	reveals: MayChangeRooms,
	when: { doorCode: { while: { door: ['code'] }, needed: true } },
	access: { doorCode: { hidden: ({ person }) => person.role !== 'office' } },
	commands: [SetPassword],
	decide: { SetPassword: (_, { password }) => ({ password }) }
}) {}

export class Mailboxes extends Records.Resource('Mailboxes', {
	from: MailboxRecord,
	right: MayOpenRooms,
	title: 'name',
	copies: true,
	imports: MayOpenRooms,
	exports: MayOpenRooms,
	actions: [
		Admin.Action('SetPassword', {
			command: SetPassword,
			right: MayChangeRooms,
			on: MailboxRecord.schema,
			title: 'Set password',
			given: { id: 'id' }
		})
	]
}) {}

const resources = Records.all(Mailboxes);
class Post extends Domain.Model('Post', resources) {}
class PostApi extends Domain.Api('PostApi', { model: Post }) {}
export class PostAdmin extends Admin.Panel('PostAdmin', {
	serves: PostApi,
	resources: [Mailboxes]
}) {}
const post = connect(PostApi);

export const FIRST = 'Quagmire first word';
export const CODE = 'Quagmire code';
const sealed = (id: string, value: string) => plainSecret('Mailbox', id, value);

export const openPost = Effect.fn(function* ({ closed = false } = {}) {
	const services = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Post.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provide(PeopleLive),
			Layer.provideMerge(GuardsLive),
			Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
			Layer.provideMerge(RecordStore.layerMemory),
			Layer.provide(
				Domain.VaultLive.pipe(Layer.provide(Domain.NoKeyWrap), Layer.provide(Domain.MemoryKeyStore))
			),
			Layer.provide(
				Layer.succeed(SecretKeys, {
					closed: () => Effect.succeed(closed),
					remembers: () => Effect.void,
					hasRoot: Effect.succeed(true),
					among: () => Effect.succeed([])
				})
			)
		)
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write(
		[OFFICE, RECEPTION].map((id) => ({ id, row: personWith(id), stream: 'script', seq: 1 }))
	);
	const client = withRows(
		yield* Effect.provide(
			PostApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${OFFICE}:script`)))
		),
		PostApi,
		services
	);
	const { commits } = yield* client.CreateMailbox({
		id: 'info',
		name: 'Info',
		password: sealed('info', FIRST),
		recovery: sealed('info', CODE)
	});
	yield* client.MailboxDetails({ id: 'info' }, { atLeast: commits });
	const inProcess = besideThePage(PostApi, services);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(PostAdmin, {
		title: 'Post',
		fieldTypes,
		sources: post.sources(Mailboxes).pipe(Layer.provide(post.layer), Layer.provide(asCaller)),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: 'Post' })
	});
	const open = Effect.fn(function* (url: string, person = OFFICE) {
		const session = yield* visit('', { url, person, views, measured: true });
		yield* session.answered;
		const press = (at: Parameters<typeof session.click>[0]) =>
			Effect.andThen(session.click(at), session.answered);
		return {
			...session,
			press,
			pressButton: (name: string) => press(button(name)),
			submit: (name: string) => press(within(button(name)))
		};
	});
	const read = (field: 'password' | 'recovery' | 'doorCode', id = 'info') =>
		Effect.map(client.MailboxSecret({ id, field }), (text) => text && Redacted.value(text));
	const names = Effect.map(
		client.MailboxPage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 25,
			after: null
		}),
		({ entries }) => entries.map(({ record }) => record)
	);
	return { client, open, read, views, records: names };
});

export const openPostWithoutCode = Effect.gen(function* () {
	const { client, views } = yield* openPost();
	const changes = [{ door: 'code', doorCode: sealed('info', CODE) }, { door: 'key' }] as const;
	yield* Effect.forEach(changes, (each, at) =>
		client.UpdateMailbox({ id: 'info', revision: at + 1, changes: each })
	);
	const door = Effect.map(client.MailboxDetails({ id: 'info' }), (found) => found?.record.door);
	return { views, door };
});
