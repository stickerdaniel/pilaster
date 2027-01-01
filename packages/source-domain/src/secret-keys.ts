import * as Domain from '@alchemy.run/domain';
import { KeyStore } from '@alchemy.run/domain/KeyStore';
import { SqlKeyStore } from '@alchemy.run/domain/SqlKeyStore';
import * as Cause from 'effect/Cause';
import * as Config from 'effect/Config';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as SchemaIssue from 'effect/SchemaIssue';
import { SqlClient } from 'effect/sql/SqlClient';
import { PRODUCT_NAME, refuse } from '#repo/core/internal';
import { SecretKeys, type KeysNote } from './secret-service.ts';
import { openKeysNote, type RecordStore } from './store.ts';

export { layerSecretsMemory } from './secret-memory.ts';

type Secret = Redacted.Redacted<string>;
type Asking<A> = Effect.Effect<A, Domain.VaultError>;

export interface RootKey {
	readonly name: string;
	readonly key: Secret | Config.Config<Secret>;
}

export interface KeysSetup<E = never, R = never> {
	readonly root: RootKey;
	readonly former?: readonly RootKey[];
	readonly client: Layer.Layer<SqlClient, E, R>;
}

interface Store {
	readonly get: (subject: string) => Asking<Option.Option<string>>;
	readonly create: (subject: string, key: string) => Asking<string>;
	readonly delete: (subject: string) => Asking<void>;
}

interface Wrap {
	readonly make: (subject: string) => Asking<{ readonly key: string; readonly wrapped: string }>;
	readonly unwrap: (subject: string, wrapped: string) => Asking<string>;
}

const TABLE = 'vault_keys';
const ROOT = `${PRODUCT_NAME}-root/`;
const BARE = 'r1.';
const NAME = /^[A-Za-z0-9-]+$/;
const AT_ONCE = 500;

const RecordKey = Domain.Sealed(Schema.Struct({ subject: Schema.String, key: Schema.String }));

const rootOf = (name: string) => ROOT + name;
const failed = (subject: string, reason: string) => Domain.VaultError.make({ subject, reason });

const failedOn = (subject: string) => () =>
	failed(subject, 'the database of the keys does not answer');
const answered = <A>(note: Effect.Effect<A>): Asking<A> =>
	Effect.catchCause(note, () =>
		Effect.fail(failed(ROOT, 'the database of the records does not answer'))
	);
const UNBEGUN =
	'their table has no root key yet, and a server with the tables of the records has to make it';
const LOST = 'their table has no root key. Restore it, or set the address of the right one';

const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1();
const unreadyIn = (failure: unknown) => {
	const found =
		failure instanceof Config.ConfigError && Schema.isSchemaError(failure.cause)
			? issuesOf(failure.cause.issue).issues
			: [];
	const names = found.map(({ path = [] }) => path.map(String).join('_'));
	return names.length > 0
		? `The setting ${names.join(' and ')} is missing or does not fit`
		: 'Nobody can reach the root key or the database of the keys';
};

const checkNames = ({ root, former = [] }: Pick<KeysSetup, 'root' | 'former'>) => {
	const names = [root, ...former].map(({ name }) => name);
	const odd = names.find((name) => !NAME.test(name));
	if (odd !== undefined)
		refuse(
			`The root key "${odd}" has a name that no row can hold. Use letters, digits and hyphens, such as the year`
		);
	const twice = names.find((name, at) => names.indexOf(name) !== at);
	if (twice !== undefined)
		refuse(`Two root keys have the name ${twice}. Give each key a name of its own`);
};

const serviceOf = <I, S>(tag: Context.Key<I, S>, layer: Layer.Layer<I>) =>
	Effect.map(Effect.scoped(Layer.build(layer)), (built) => Context.get(built, tag));

const onceDone = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.cachedWithTTL(effect, (exit) => (Exit.isSuccess(exit) ? Duration.infinity : 0));

const openRows = Effect.fnUntraced(function* <E, R>(client: Layer.Layer<SqlClient, E, R>) {
	const scope = yield* Effect.scope;
	const connected = yield* Layer.buildWithScope(client, scope).pipe(
		Effect.map((built) => Context.get(built, SqlClient).withoutTransforms()),
		Effect.provideContext(yield* Effect.context<R>()),
		Effect.catchDefect(Effect.fail),
		onceDone
	);
	const rows = yield* Effect.gen(function* () {
		const sql = yield* connected;
		yield* sql.withTransaction(
			Effect.andThen(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${TABLE}, 0))`,
				sql`CREATE TABLE IF NOT EXISTS ${sql(TABLE)} (subject TEXT PRIMARY KEY, key TEXT NOT NULL)`
			)
		);
		const store = yield* serviceOf(
			KeyStore,
			SqlKeyStore({ table: TABLE }).pipe(Layer.provide(Layer.succeed(SqlClient, sql)))
		);
		return { sql, store: store as unknown as Store };
	}).pipe(
		Effect.mapError(() => failed(ROOT, 'the database of the keys does not answer')),
		onceDone
	);
	return { connected, rows };
});

const openKeys = Effect.fnUntraced(function* <E, R>(
	{ root, former = [], client }: KeysSetup<E, R>,
	noted: () => KeysNote | undefined = () => undefined
) {
	const { connected, rows } = yield* openRows(client);
	const provider = yield* ConfigProvider.ConfigProvider;
	const roots = [root, ...former];
	const store: Store = {
		get: (subject) => Effect.flatMap(rows, ({ store }) => store.get(subject)),
		create: (subject, key) => Effect.flatMap(rows, ({ store }) => store.create(subject, key)),
		delete: (subject) => Effect.flatMap(rows, ({ store }) => store.delete(subject))
	};
	const stored = Layer.succeed(KeyStore, store);
	const notRoot = (subject: string) =>
		subject.startsWith(ROOT)
			? Effect.fail(failed(subject, 'its name is kept for the root keys'))
			: Effect.void;
	const ofRecords = Layer.succeed(KeyStore, {
		get: (subject: string) => Effect.andThen(notRoot(subject), store.get(subject)),
		create: (subject: string, key: string) =>
			Effect.andThen(notRoot(subject), store.create(subject, key)),
		delete: (subject: string) => Effect.andThen(notRoot(subject), store.delete(subject))
	});

	const settingOf = ({ key }: RootKey) =>
		Redacted.isRedacted(key)
			? Effect.succeed(key)
			: Effect.provideService(key, ConfigProvider.ConfigProvider, provider);
	const readOf = (each: RootKey): Asking<Secret> =>
		settingOf(each).pipe(
			Effect.filterOrFail((read) => Redacted.value(read).trim() !== ''),
			Effect.mapError(() => failed(rootOf(each.name), `the root key ${each.name} is not set`))
		);
	const opened = new Map<
		string,
		{ readonly wrap: Wrap; readonly vault: Domain.Vault['Service'] }
	>();
	const openedWith = Effect.fnUntraced(function* (each: RootKey) {
		const read = yield* readOf(each);
		const known = opened.get(Redacted.value(read));
		if (known) return known;
		const wrapping = Domain.RootKeyWrap(read);
		const made = {
			wrap: (yield* serviceOf(Domain.KeyWrap, wrapping)) as unknown as Wrap,
			vault: yield* serviceOf(
				Domain.Vault,
				Domain.VaultLive.pipe(Layer.provide(wrapping), Layer.provide(stored))
			)
		};
		opened.set(Redacted.value(read), made);
		return made;
	});

	const standing = Effect.gen(function* () {
		const { sql } = yield* rows;
		const [held] = yield* sql<{ readonly kept: boolean | null; readonly own: boolean | null }>`
			SELECT bool_or(subject = ${rootOf(root.name)}) AS kept,
				bool_or(starts_with(key, ${`${root.name}/`})) AS own FROM ${sql(TABLE)}`;
		if (held?.kept) return 'kept';
		if (held?.own) return 'lost';
		return held?.own === false ? 'others' : 'empty';
	}).pipe(
		Effect.catchTag('SqlError', failedOn(ROOT)),
		Effect.catchDefect(() => failedOn(ROOT)())
	);
	const fresh = (yield* serviceOf(Domain.KeyWrap, Domain.NoKeyWrap)) as unknown as Wrap;
	const wrapped = Effect.fnUntraced(function* (subject: string, key: string) {
		const { vault } = yield* openedWith(root);
		const { box } = yield* vault.seal(RecordKey, rootOf(root.name), { subject, key });
		return `${root.name}/${box}`;
	});
	const unwrap = Effect.fnUntraced(function* (subject: string, text: string) {
		if (text.startsWith(BARE))
			return yield* Effect.firstSuccessOf(
				roots.map((each) =>
					Effect.flatMap(openedWith(each), ({ wrap }) => wrap.unwrap(subject, text))
				)
			);
		const at = text.indexOf('/');
		const [name, box] = [text.slice(0, at), text.slice(at + 1)];
		const found = roots.find((each) => each.name === name);
		if (!found) return yield* failed(subject, 'no root key of this server opens its key');
		const { vault } = yield* openedWith(found);
		const held = yield* vault.open(RecordKey, { subject: rootOf(name), box });
		if (Option.isNone(held) || held.value.subject !== subject)
			return yield* failed(subject, 'its key was wrapped for another record or another root key');
		return held.value.key;
	});
	let isNoted = false;
	const begin = Effect.gen(function* () {
		const note = noted();
		const hasBegun = isNoted || (note && (yield* answered(note.stands())));
		const stands = yield* standing;
		if (stands === 'lost' || (stands === 'empty' && hasBegun)) return 'lost';
		if (stands === 'empty' && !note) return yield* failed(ROOT, UNBEGUN);
		if (stands !== 'kept') yield* wrapped(rootOf(root.name), '');
		if (note && !hasBegun) yield* answered(note.write());
		isNoted = note !== undefined;
		return 'open';
	});
	const wrap: Wrap = {
		make: Effect.fnUntraced(function* (subject) {
			if ((yield* begin) === 'lost') return yield* failed(subject, LOST);
			const { key } = yield* fresh.make(subject);
			return { key, wrapped: yield* wrapped(subject, key) };
		}),
		unwrap
	};
	const vault = yield* serviceOf(
		Domain.Vault,
		Domain.VaultLive.pipe(
			Layer.provide(Layer.succeed(Domain.KeyWrap, wrap as unknown as Domain.KeyWrap['Service'])),
			Layer.provide(ofRecords)
		)
	);
	const heldBy = Effect.fnUntraced(function* (each: RootKey) {
		const { wrap } = yield* openedWith(each);
		const row = yield* store.get(rootOf(each.name));
		return Option.map(row, (held) => wrap.unwrap(rootOf(each.name), held));
	});
	const isKept = Effect.fnUntraced(function* (each: RootKey) {
		const held = yield* heldBy(each);
		if (Option.isSome(held)) yield* held.value;
		return Option.isSome(held);
	});
	const settings = Effect.forEach(
		[...roots.map(settingOf), Effect.timeout(connected, '2 seconds')],
		(reading: Effect.Effect<unknown, unknown>) =>
			Effect.catchCause(reading, (cause) =>
				Effect.logWarning(`${unreadyIn(Cause.squash(cause))}, so nobody can open or save a secret`)
			),
		{ discard: true }
	);
	const look = Effect.tap(begin, (stands) => (stands === 'open' ? isKept(root) : Effect.void));
	const opensFor = (subject: string) =>
		Effect.flatMap(
			store.get(subject),
			Option.match({
				onNone: () => Effect.void,
				onSome: (held) => Effect.asVoid(unwrap(subject, held))
			})
		);
	return { settings, look, opensFor, rows, roots, vault, wrapped, unwrap, heldBy, isKept };
});

const warn = (cause: unknown) => Effect.logWarning('Nobody can open or save a secret', cause);

export const layerSecrets = <E, R>(setup: KeysSetup<E, R>) => {
	checkNames(setup);
	return Layer.effectContext(
		Effect.gen(function* () {
			let note: KeysNote | undefined;
			const { settings, rows, vault, look, opensFor } = yield* openKeys(setup, () => note);
			yield* settings;
			const now = look.pipe(
				Effect.timeout('2 seconds'),
				Effect.catchCause((cause) => Effect.as(warn(cause), 'closed' as const))
			);
			const state = yield* Effect.cachedWithTTL(now, (exit) =>
				Exit.isSuccess(exit) && exit.value === 'lost' ? 0 : '30 seconds'
			);
			const lost = yield* Effect.cachedWithTTL(warn(failed(ROOT, LOST)), '30 seconds');
			const isShut = (subject: string) =>
				opensFor(subject).pipe(
					Effect.timeout('2 seconds'),
					Effect.as(false),
					Effect.catchCause((cause) => Effect.as(warn(cause), true))
				);
			const closed = (subject?: string) =>
				Effect.flatMap(state, (stands) => {
					if (stands === 'lost') return Effect.as(lost, true);
					if (stands === 'closed') return Effect.succeed(true);
					return subject === undefined ? Effect.succeed(false) : isShut(subject);
				});
			const hasRoot = now.pipe(
				Effect.tap((stands) => (stands === 'lost' ? lost : Effect.void)),
				Effect.map((stands) => stands === 'open')
			);
			const remembers = (kept: KeysNote) => Effect.sync(() => void (note = kept));
			const among = (subjects: readonly string[]) =>
				subjects.length === 0
					? Effect.succeed([])
					: Effect.flatMap(rows, ({ sql }) =>
							sql<{ readonly subject: string }>`
								SELECT subject FROM ${sql(TABLE)} WHERE subject = ANY (${subjects}::text[])`.pipe(
								Effect.map((found) => found.map(({ subject }) => subject)),
								Effect.mapError(failedOn(subjects[0] ?? ''))
							)
						);
			return Context.make(Domain.Vault, vault).pipe(
				Context.add(SecretKeys, { closed, remembers, hasRoot, among })
			);
		})
	);
};

export const rewrapSecrets = <E, R>(setup: KeysSetup<E, R>) => {
	checkNames(setup);
	return Effect.gen(function* () {
		const { rows, wrapped, unwrap, isKept } = yield* openKeys(setup);
		const { name } = setup.root;
		if (!(yield* isKept(setup.root)))
			return yield* failed(
				rootOf(name),
				`no server has used the root key ${name} yet. Open the page of a record with a secret once`
			);
		const { sql } = yield* rows;
		const waits = sql`NOT starts_with(subject, ${ROOT}) AND NOT starts_with(key, ${`${name}/`})`;
		const after = (last: string) =>
			sql<{ readonly subject: string; readonly key: string }>`
				SELECT subject, key FROM ${sql(TABLE)} WHERE ${waits} AND subject > ${last}
				ORDER BY subject LIMIT ${AT_ONCE}`;
		const again = Effect.fnUntraced(
			function* ({ subject, key }: { readonly subject: string; readonly key: string }) {
				const next = yield* wrapped(subject, yield* unwrap(subject, key));
				const written = yield* sql`UPDATE ${sql(TABLE)} SET key = ${next}
					WHERE subject = ${subject} AND key = ${key} RETURNING subject`;
				return written.length;
			},
			Effect.catchTag('VaultError', () => Effect.succeed(0))
		);
		let moved = 0;
		let last: string | undefined = '';
		while (last !== undefined) {
			const page: ReadonlyArray<{ readonly subject: string; readonly key: string }> =
				yield* after(last);
			const done = yield* Effect.forEach(page, again, { concurrency: 8 });
			moved += done.reduce((sum, count) => sum + count, 0);
			last = page.at(-1)?.subject;
		}
		const [rest] = yield* sql<{ readonly left: number; readonly one: string | null }>`
			SELECT count(*)::int AS left, min(subject) AS one FROM ${sql(TABLE)} WHERE ${waits}`;
		return { moved, left: rest?.left ?? 0, one: rest?.one ?? null };
	}).pipe(Effect.catchTag('SqlError', failedOn(rootOf(setup.root.name))), Effect.scoped);
};

export const forgetSecrets = <E, R>(
	name: string,
	setup: KeysSetup<E, R>,
	{ removes }: { readonly removes?: number } = {}
) => {
	checkNames(setup);
	return Effect.gen(function* () {
		const { rows, roots, heldBy } = yield* openKeys(setup);
		const known = roots.find((each) => each.name === name);
		if (known) {
			const held = yield* heldBy(known);
			if (Option.isSome(held) && (yield* Effect.isSuccess(held.value)))
				return yield* failed(rootOf(name), `the root key ${name} opens its secrets, so they stay`);
		}
		const { sql } = yield* rows;
		return yield* sql.withTransaction(
			Effect.gen(function* () {
				const removed = yield* sql`DELETE FROM ${sql(TABLE)}
					WHERE starts_with(key, ${`${name}/`}) RETURNING subject`;
				const itself = yield* sql`DELETE FROM ${sql(TABLE)}
					WHERE subject = ${rootOf(name)} RETURNING subject`;
				const count = removed.length;
				if (count + itself.length === 0)
					return yield* failed(rootOf(name), `no secret lies under the root key ${name}`);
				if (count !== removes)
					return yield* failed(
						rootOf(name),
						`the secrets of ${count} ${count === 1 ? 'record' : 'records'} lie under the root key ${name}, and removing its keys loses them for good. To do so, call it again with { removes: ${count} }`
					);
				yield* sql`INSERT INTO ${sql(TABLE)} VALUES (${ROOT}, '') ON CONFLICT DO NOTHING`;
				return { removed: count };
			})
		);
	}).pipe(Effect.catchTag('SqlError', failedOn(rootOf(name))), Effect.scoped);
};

export interface CountsSecrets {
	readonly sealed: Effect.Effect<number, never, RecordStore>;
}

export const restartSecrets = <E, R>(
	{ sealed }: CountsSecrets,
	setup: KeysSetup<E, R>,
	{ loses }: { readonly loses?: number } = {}
) => {
	checkNames(setup);
	return Effect.gen(function* () {
		const { rows } = yield* openKeys(setup);
		const { sql } = yield* rows;
		const { stands } = yield* openKeysNote;
		const hasBegun = yield* answered(stands());
		const count = yield* sealed;
		return yield* sql.withTransaction(
			Effect.gen(function* () {
				yield* sql`LOCK TABLE ${sql(TABLE)} IN EXCLUSIVE MODE`;
				const [held] = yield* sql`SELECT 1 FROM ${sql(TABLE)} LIMIT 1`;
				if (held) return yield* failed(ROOT, 'their table has keys, so nothing begins again');
				if (!hasBegun)
					return yield* failed(
						ROOT,
						'the project has no secret yet, so their table begins by itself'
					);
				if (count !== loses)
					return yield* failed(
						ROOT,
						`${count} ${count === 1 ? 'record has' : 'records have'} a secret, and beginning again without the former keys loses them for good. To do so, call it again with { loses: ${count} }`
					);
				yield* sql`INSERT INTO ${sql(TABLE)} VALUES (${ROOT}, '')`;
				return { lost: count };
			})
		);
	}).pipe(Effect.catchTag('SqlError', failedOn(ROOT)), Effect.scoped);
};
