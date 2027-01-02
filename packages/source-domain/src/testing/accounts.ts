import * as Domain from '@alchemy.run/domain';
import * as InMemory from '@alchemy.run/domain/InMemory';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Redacted from 'effect/Redacted';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Tracer from 'effect/Tracer';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import {
	connect,
	FieldClosed,
	RecordArchived,
	RecordMissing,
	recordsOf,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '../index.ts';
import { layerSecretsMemory } from '../secret-memory.ts';
import type { SecretKeys } from '../secret-service.ts';
import { writingTo } from './log.ts';
import { Hosted } from './hosted.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	lacks: Schema.Array(Schema.String)
});
type Someone = typeof Someone.Type;

const person = (id: string, ...lacks: readonly string[]): Someone => ({
	id,
	name: `${id[0]?.toUpperCase()}${id.slice(1)}`,
	lacks
});
const PEOPLE = {
	ada: person('ada'),
	bo: person('bo', 'Vault/MayReveal'),
	gil: person('gil', 'Vault/MayRead'),
	kim: person('kim', 'board'),
	max: person('max', 'recovery')
};
export type PersonId = keyof typeof PEOPLE;

class Asker extends Domain.RequestContext<Asker>()('Vault/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
const needs = { error: NotAllowed };
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Vault/SignedIn', {
	...needs,
	requiredForClient: true
}) {}
class MayRead extends RpcMiddleware.Service<MayRead, { requires: Asker }>()(
	'Vault/MayRead',
	needs
) {}
class MayEdit extends RpcMiddleware.Service<MayEdit, { requires: Asker }>()(
	'Vault/MayEdit',
	needs
) {}
class MayDelete extends RpcMiddleware.Service<MayDelete, { requires: Asker }>()(
	'Vault/MayDelete',
	needs
) {}
class MayReveal extends RpcMiddleware.Service<MayReveal, { requires: Asker }>()(
	'Vault/MayReveal',
	needs
) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.includes(key);

export const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const readable = Schema.makeFilter((text: string) => {
	if (text.endsWith('unreadable')) throw new Error(`Nobody can read ${text}`);
	return true;
});
const Account = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	board: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
	password: Schema.NullOr(Admin.Secret(Schema.String.check(Schema.isMinLength(8), readable))),
	recovery: Schema.NullOr(Admin.Secret(Schema.String.annotate({ title: 'Recovery code' }))).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	),
	door: Admin.Choice({ key: 'Key', code: 'Code' }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed('key' as const))
	),
	doorCode: Schema.NullOr(Admin.Secret(Schema.String)).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	)
});
class PasswordSet extends Domain.Event('PasswordSet', snapshotOf(Account)) {}
class SetPassword extends Domain.Command('SetPassword', {
	middleware: [SignedIn, MayEdit],
	input: { id: Schema.String, password: Account.fields.password },
	events: [PasswordSet],
	rejects: [RecordMissing, RecordArchived, RecordUnfit, FieldClosed]
}) {}

const Pin = Domain.Sealed(Schema.String);
class ContractSigned extends Domain.Event('ContractSigned', {
	id: Schema.String,
	pin: Pin
}) {}
export class SignContract extends Domain.Command('SignContract', {
	input: { id: Schema.String, pin: Pin },
	events: [ContractSigned]
}) {}
export class Contract extends Domain.Aggregate('Contract', {
	id: Schema.String,
	state: Schema.Struct({ pins: Schema.Array(Pin) }),
	initial: { pins: [] },
	commands: [SignContract],
	keyOf: ({ id }) => id,
	decide: { SignContract: (_, { id, pin }) => Effect.succeed([new ContractSigned({ id, pin })]) },
	evolve: { ContractSigned: ({ pins }, { pin }) => ({ pins: [...pins, pin] }) }
}) {}

interface Release {
	readonly reveals?: boolean;
	readonly closed?: boolean;
	readonly version?: number;
}

const accountsAt = ({ reveals = true, closed = false, version = 0 }: Release) => {
	class AccountRecord extends Records.Aggregate('Account', {
		schema: Account,
		right: MayEdit,
		deletes: MayDelete,
		sees: ({ lacks }) => (lacks.includes('board') ? { board: false } : {}),
		reveals: (reveals ? MayReveal : undefined) as typeof MayReveal,
		access: {
			password: { readOnly: () => closed },
			recovery: { hidden: ({ person }) => person.lacks.includes('recovery') }
		},
		when: { doorCode: { while: { door: ['code'] }, needed: true } },
		commands: [SetPassword],
		decide: { SetPassword: (_, { password }) => ({ password }) }
	}) {}
	const Set = Admin.Action('SetPassword', {
		command: SetPassword,
		right: MayEdit,
		on: AccountRecord.schema,
		title: 'Set password',
		given: { id: 'id' }
	});
	class Letters extends Records.Lens('Letters', {
		from: AccountRecord,
		where: () => ({ name: { startsWith: 'Mail' } }),
		list: ['name', 'password']
	}) {}
	class Accounts extends Records.Resource('Accounts', {
		from: AccountRecord,
		version,
		right: MayRead,
		title: 'name',
		search: ['name'],
		filters: ['name'],
		sorts: ['id', 'name'],
		actions: [Set],
		exports: MayRead,
		imports: MayEdit,
		lenses: [Letters]
	}) {}
	const resources = Records.all(Accounts);
	class Safe extends Domain.Model('Safe', {
		...resources,
		aggregates: [...resources.aggregates, Contract]
	}) {}
	class SafeApi extends Domain.Api('SafeApi', { model: Safe }) {}
	return {
		SafeApi,
		AccountRecord,
		Accounts,
		resources,
		live: resources.guards.pipe(Layer.provideMerge(Safe.layer(resources.layer)))
	};
};

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		return yield* holds(yield* Asker)(right) ? effect : new NotAllowed();
	});
const guardsLive = Layer.mergeAll(
	Layer.succeed(SignedIn, (effect, { headers }) =>
		Effect.provideService(effect, Asker, PEOPLE[headers['person'] as PersonId])
	),
	Layer.succeed(MayRead, allow(MayRead)),
	Layer.succeed(MayEdit, allow(MayEdit)),
	Layer.succeed(MayDelete, allow(MayDelete)),
	Layer.succeed(MayReveal, allow(MayReveal)),
	Layer.succeed(Records.People, {
		now: (id) => Effect.succeed(PEOPLE[id as PersonId] ?? null)
	})
);

const plainly = (_: string, value: unknown) => (typeof value === 'bigint' ? String(value) : value);

const watching = () => {
	const spans: Tracer.NativeSpan[] = [];
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options);
			spans.push(span);
			return span;
		}
	});
	return {
		layer: Layer.succeed(Tracer.Tracer, tracer),
		told: () =>
			spans.map(({ name, attributes, events, status }) =>
				JSON.stringify(
					[name, [...attributes], events, status._tag === 'Ended' ? String(status.exit) : ''],
					plainly
				)
			)
	};
};

export const plainVault = layerSecretsMemory(Redacted.make('the root key of these tests'));

export const openAccounts = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host,
	vault = plainVault,
	clock,
	...release
}: Release & {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: ReturnType<typeof InMemory.make>['layer'];
	readonly vault?: Layer.Layer<Domain.Vault | SecretKeys, unknown>;
	readonly clock?: Clock.Clock;
} = {}) {
	const heard: string[] = [];
	const spans = watching();
	const made = accountsAt(release);
	const { SafeApi, Accounts } = made;
	const context = yield* Layer.build(
		made.live.pipe(
			Layer.provide(host ? Layer.empty : WorkflowEngine.layerMemory),
			Layer.provide(host ?? InMemory.make().layer),
			Layer.provideMerge(store),
			Layer.provideMerge(vault),
			Layer.provideMerge(guardsLive),
			Layer.provideMerge(spans.layer),
			Layer.provideMerge(Logger.layer([writingTo(heard)])),
			Layer.provideMerge(Layer.succeed(References.MinimumLogLevel, 'Trace')),
			Layer.provide(clock ? Layer.succeed(Clock.Clock, clock) : Layer.empty)
		)
	).pipe(Effect.provideService(Hosted, SafeApi.model));
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const carry = (id: PersonId) =>
		RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
			next({ ...request, headers: Headers.set(request.headers, 'person', id) })
		);
	const as = (id: PersonId) => here(Effect.provide(SafeApi.clientInProcess, carry(id)));
	const sourceOf = (id: PersonId) =>
		here(
			Effect.flatMap(
				Layer.build(
					connect(SafeApi).layer.pipe(
						Layer.provide(SafeApi.layerClientInProcess),
						Layer.provide(carry(id))
					)
				),
				(sources) => Effect.provide(connect(SafeApi).source(Accounts), sources)
			)
		);
	const asOf = <A, E, R>(id: PersonId, effect: Effect.Effect<A, E, R>) =>
		Effect.provideService(effect, Asker, PEOPLE[id]);
	return { ...made, here, asOf, as, sourceOf, heard, spans: spans.told, ada: yield* as('ada') };
});
export type OpenAccounts = Effect.Success<ReturnType<typeof openAccounts>>;

export const plain = (id: string, value: unknown) => ({
	subject: `Account/${id}`,
	box: `plain.${JSON.stringify(value)}`
});
