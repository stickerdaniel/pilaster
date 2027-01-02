# Storage

The admin has two stores:

- **The events.** Domain keeps each change of a record as an event. They are the truth. They change in two cases alone: when a person [deletes a record for good](#delete-a-record-for-good), and when the server clears what a run or a desk kept.
- **The tables.** Each resource has one table, filled from the events, and a [link](resources.md#links-in-the-history) has a second one for its past. The list, the search, the filters and the counts read it.

## In memory

`Domain.InMemory` and `RecordStore.layerMemory` keep both in the server's memory. They fit tests and a first look. Everything is gone after a restart. When you restart such a server while a person exports a list, they can get a file without the last rows, and the page calls it saved.

```ts src/server.ts
const ShopLive = resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
	Layer.provideMerge(SignedInLive)
);
```

## In Postgres

A server that you start with `node` has its events only in memory. Records that survive a restart need a host in place of `Domain.InMemory`, and Domain puts a model on its hosts with a deploy of [Alchemy](https://alchemy.run). The admin is tested on [Effect Cluster](https://alchemy.run/domain/effect-cluster), which keeps the events in Postgres. Domain also runs on Cloudflare and on Rivet.

This is the shop on Docker Swarm, with the events and the tables in one Postgres. All files are in `src`.

```sh
bun add @alchemy.run/effect-cluster@2.0.0-beta.88 @alchemy.run/docker@2.0.0-beta.88 alchemy@2.0.0-beta.88 @effect/sql-pg@4.2.3 @effect/platform-bun@4.2.3
```

`store.ts` has the tables. The host sets `CLUSTER_DATABASE_URL`, and the server makes the tables and their indexes at the first request. The tables stand in the database of the events: with `model`, the server finds the events of the shop there and adds the records that a table lacks. Without the events a table with a [new `version`](#change-a-schema) stays empty, nobody can [export](resources.md#export-a-list) a list, and the log says so after a minute. A second model needs a database of its own for its events and tables, and a `StoreLive` of its own.

```ts store.ts
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import { layerPostgres } from 'pilaster/domain/postgres';
import { Shop } from './shop.ts';

export const StoreLive = layerPostgres(
	PgClient.layerConfig({ url: Config.Redacted('CLUSTER_DATABASE_URL') }),
	{ model: Shop }
);
```

`host.ts` has the database, two runners for the records, and the shop on them.

```ts host.ts
import * as DomainCluster from '@alchemy.run/domain/EffectCluster';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as ClusterDocker from '@alchemy.run/effect-cluster/Docker';
import * as Layer from 'effect/Layer';
import { resources, Shop } from './shop.ts';
import { SignedInLive } from './sign-in.ts';
import { StoreLive } from './store.ts';

export const Database = ClusterDocker.Database('Records');
const Runners = ClusterDocker.SwarmPool('Runners', { replicas: 2 }).pipe(Layer.provide(Database));

const EventsLive = DomainCluster.layerEntities().pipe(
	Layer.provide(Cluster.layerObjectHost('Shop', { main: import.meta.url, pool: Runners }))
);

export default resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([EventsLive, StoreLive]),
	Layer.provideMerge(SignedInLive)
);
```

`service.ts` is the server in place of `server.ts`.

```ts service.ts
import * as Docker from '@alchemy.run/docker';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import ShopLive, { Database } from './host.ts';
import { ShopApi } from './shop.ts';
import { CloseSession, OpenSession } from './sign-in.ts';

const Api = Layer.unwrap(Effect.map(ShopApi, ({ fetch }) => HttpRouter.add('*', '/api/*', fetch)));

export default class ShopServer extends Docker.Service<ShopServer>()(
	'Server',
	Effect.gen(function* () {
		const { url, network } = yield* Cluster.Database.Database;
		return {
			main: import.meta.url,
			port: 3000,
			ports: [{ external: 3000, internal: 3000, mode: 'host' as const }],
			environment: { CLUSTER_DATABASE_URL: url },
			networks: network?.kind === 'docker' ? [{ name: network.name }] : []
		};
	}).pipe(Effect.provide(Database)),
	Effect.gen(function* () {
		const scope = yield* Scope.make();
		const web = Layer.mergeAll(OpenSession, CloseSession, Api).pipe(Layer.provide(ShopLive));
		const fetch = yield* HttpRouter.toHttpEffect(web).pipe(Scope.provide(scope));
		return { fetch };
	})
) {}
```

`stack.ts` names what the deploy starts.

```ts stack.ts
import * as Docker from '@alchemy.run/docker';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as Alchemy from 'alchemy';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import ShopServer from './service.ts';

export default Alchemy.Stack(
	'Shop',
	{
		providers: Layer.mergeAll(Docker.providers(), Cluster.providers()),
		state: Alchemy.localState()
	},
	Effect.map(ShopServer, ({ name }) => ({ service: name }))
);
```

The deploy starts Postgres, the runners and the server in the Docker of your terminal. That Docker needs `docker swarm init` once.

```sh
bunx alchemy deploy src/stack.ts
```

Alchemy shows its plan and asks for a yes. In CI nobody can answer, so add `--yes` there.

The server answers on port 3000. Serve the folder `dist` of `bunx vite build` with a web server, and pass `/api` on to this port.

The lists and the pages follow a change a moment later, because they are filled from the events. A script that reads right after a change can get the record from before it. The answer to a generated command has the new `revision`, so the script can wait for it.

### Accounts

The example keeps its one account in the code, in `accounts.ts`. In a real project the accounts come from your identity provider or from a table. Three places read them:

- the route `/api/sign-in`, with an email and a password
- `SignedInLive`, at each request
- [`Records.People`](rights.md#who-a-run-works-for), while a run or an import works. `Layer.succeed(Records.People, { now: accounts.find })` is its layer here

The server and the runners both have `CLUSTER_DATABASE_URL`, and a table of your own can stand beside the others. For the sign-in of the example, `accounts.ts` gets this content:

```ts accounts.ts
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { matches, type Kept } from './passwords.ts';

interface Person {
	readonly id: string;
	readonly name: string;
}

const opened = Layer.build(
	PgClient.layerConfig({ url: Config.Redacted('CLUSTER_DATABASE_URL') })
).pipe(
	Effect.map((built) => Context.get(built, PgClient.PgClient)),
	Scope.provide(Scope.makeUnsafe()),
	Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Duration.infinity : 0)),
	Effect.runSync
);

export const accounts = {
	signIn: (email: string, password: string) =>
		Effect.gen(function* () {
			const sql = yield* opened;
			const [account] = yield* sql<Person & Kept>`
				SELECT id, name, salt, hash FROM accounts WHERE email = ${email.trim().toLowerCase()}`;
			const fits = yield* matches(password, account);
			return account && fits ? { id: account.id, name: account.name } : undefined;
		}).pipe(Effect.orDie),
	find: (id = '') =>
		Effect.gen(function* () {
			const sql = yield* opened;
			const [person] = yield* sql<Person>`SELECT id, name FROM accounts WHERE id = ${id}`;
			return person;
		}).pipe(Effect.orDie)
};
```

[`passwords.ts`](../examples/shop/src/passwords.ts) of the example stays as it is. It keeps a `scrypt` hash and a salt of its own for each person, and compares them in constant time. An unknown email costs the same work as a wrong password and gets the same answer, so nobody learns from it who has an account.

`add-account.ts` makes a password and prints the SQL for one person. The password goes to your terminal alone, and the database gets its hash:

```ts add-account.ts
import { randomBytes } from 'node:crypto';
import * as Effect from 'effect/Effect';
import { keep } from './passwords.ts';

const [id, name, email] = process.argv.slice(2);
if (!id || !name || !email) throw new Error('Give an id, a name and an email');

const password = randomBytes(15).toString('base64url');
const { salt, hash } = await Effect.runPromise(keep(password));
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
const bytes = (value: Uint8Array) => `'\\x${Buffer.from(value).toString('hex')}'`;
const values = [text(id), text(name), text(email.trim().toLowerCase()), bytes(salt), bytes(hash)];

console.error(`The password of ${email} is ${password}`);
console.log(`
CREATE TABLE IF NOT EXISTS accounts (
	id text PRIMARY KEY,
	name text NOT NULL,
	email text NOT NULL UNIQUE,
	salt bytea NOT NULL,
	hash bytea NOT NULL
);
INSERT INTO accounts (id, name, email, salt, hash) VALUES (${values.join(', ')})
ON CONFLICT (id) DO UPDATE SET
	name = excluded.name, email = excluded.email, salt = excluded.salt, hash = excluded.hash;
`);
```

After the first deploy, hand the SQL to the Postgres of the stack:

```sh
node src/add-account.ts grace 'Grace Hopper' grace@example.com |
	docker exec --interactive "$(docker ps --quiet --filter name=records)" psql --set ON_ERROR_STOP=1 --username postgres cluster
```

- The first call makes the table. Until then nobody can sign in, and the route answers with the status 500.
- A second call with the same `id` gives this person a new password. Their open sessions stay, until you [end them](#sessions). An `id` that somebody else has gives their account away, so look first.
- `DELETE FROM accounts WHERE id = 'grace'` closes the page of this person with their next request, and it stops their runs. An account that comes back with this `id` opens its former sessions again, so [end them](#sessions) too. Give the `id` to nobody else, because the history and the runs know the person by it.
- A role is one more column, in both queries and in the class of the person in `session.ts`.
- The route takes any number of tries, and the server works on two at once. Many tries at once make every other sign-in wait, so limit them in the web server in front of it.
- Port 3000 of the stack is open on every address of the machine, over plain `http`. Close it in a firewall in front of the machine, so that everybody comes through the web server and its limit. Docker [passes `ufw` by](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw).

With an identity provider, the hashes and `add-account.ts` go. The route opens a session for the person that the provider names, and `accounts.find` still says who this person is now. Forgotten passwords and a second factor are the work of the provider.

### Sessions

The example keeps its sessions in the memory of the server, so everybody signs in again after a deploy. With a sign-in of your own, keep its sessions in a database. For the sign-in of the example, `session-store.ts` gets this content:

```ts session-store.ts
import { createHash, randomUUID } from 'node:crypto';
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Persistence from 'effect/persistence/Persistence';
import * as Scope from 'effect/Scope';

const SessionsLive = Persistence.layerBackingSql.pipe(
	Layer.provide(PgClient.layerConfig({ url: Config.Redacted('CLUSTER_DATABASE_URL') }))
);

const opened = Layer.build(SessionsLive).pipe(
	Effect.flatMap((built) => Context.get(built, Persistence.BackingPersistence).make('sessions')),
	Scope.provide(Scope.makeUnsafe()),
	Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Duration.infinity : 0)),
	Effect.runSync
);

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

export const sessions = {
	open: (person: string) => {
		const token = randomUUID();
		return Effect.flatMap(opened, ({ set }) =>
			set(hashOf(token), { person }, Duration.days(7))
		).pipe(Effect.as(token), Effect.orDie);
	},
	personOf: (token: string) =>
		Effect.flatMap(opened, ({ get }) => get(hashOf(token))).pipe(
			Effect.map((found) =>
				found && 'person' in found && typeof found.person === 'string' ? found.person : undefined
			),
			Effect.orDie
		),
	close: (token: string) =>
		Effect.flatMap(opened, ({ remove }) => remove(hashOf(token))).pipe(Effect.orDie)
};
```

The table `effect_persistence` has a hash of each token, and only the browser has the token itself. A session ends after 7 days. When Postgres does not answer while a person signs out, their session stays open until then.

After a lost laptop, and for an account that goes, this statement signs a person out everywhere:

```sql
DELETE FROM effect_persistence
WHERE store_id = 'sessions' AND value::jsonb ->> 'person' = 'grace';
```

### Files beside Postgres

A resource with a [file](files.md) needs a [bucket](files.md#a-bucket) here. `layerFolder` writes into the container, and its files are gone after the next deploy or restart. The record still names them then.

The server and the runners both open the bucket. This is `files.ts`:

```ts files.ts
import * as Config from 'effect/Config';
import * as Layer from 'effect/Layer';
import { layerS3 } from 'pilaster/domain/files';

const settings = {
	endpoint: Config.String('FILES_ENDPOINT'),
	bucket: Config.String('FILES_BUCKET'),
	region: Config.String('FILES_REGION'),
	accessKey: Config.String('FILES_KEY'),
	secretKey: Config.Redacted('FILES_SECRET')
};

export const FilesLive = layerS3(settings).pipe(Layer.orDie);
export const FileSettings = Layer.effectDiscard(Config.all(settings)).pipe(Layer.orDie);
```

`host.ts` takes both. This is its new content:

```ts host-with-files.ts
import * as DomainCluster from '@alchemy.run/domain/EffectCluster';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as ClusterDocker from '@alchemy.run/effect-cluster/Docker';
import * as Layer from 'effect/Layer';
import { FileSettings, FilesLive } from './files.ts';
import { resources, Shop } from './shop.ts';
import { SignedInLive } from './sign-in.ts';
import { StoreLive } from './store.ts';

export const Database = ClusterDocker.Database('Records');
const Runners = ClusterDocker.SwarmPool('Runners', { replicas: 2 }).pipe(
	Layer.provide(Database),
	Layer.merge(FileSettings)
);

const EventsLive = DomainCluster.layerEntities().pipe(
	Layer.provide(Cluster.layerObjectHost('Shop', { main: import.meta.url, pool: Runners }))
);

export default resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([EventsLive, StoreLive, FilesLive]),
	Layer.provideMerge(SignedInLive)
);
```

Set the five values in the terminal of the deploy. Alchemy gives the server each value that its layers read, and the runners each value that the layer of their pool reads. `FileSettings` reads the five for the runners. Without it they stop at the start, and their log has a `ConfigError` for `FILES_ENDPOINT`.

### The keys of secrets

A model with an [`Admin.Secret`](fields.md#a-secret) needs `layerSecrets`. It gives `Domain.Vault`, which encrypts each value with a key of its record. These keys lie in the table `vault_keys` of a second database, and each is encrypted with the root key. The server makes the table at the first use.

```ts vault.ts
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import { layerSecrets } from 'pilaster/domain/secrets';

export const keys = {
	root: { name: '2027', key: Config.Redacted('VAULT_ROOT_KEY') },
	client: PgClient.layerConfig({ url: Config.Redacted('VAULT_DATABASE_URL') })
};
export const VaultLive = layerSecrets(keys);
```

Give each project a key database of its own, and each copy for tests too. Two copies with one key database share the key of each record, so "Delete for good" in one removes the password of the other.

Set both values in the terminal of the deploy. `VaultLive` reads them while Alchemy plans it, so the server gets them from its own layers, and the runners from the layer of their pool. This is the new content of `host.ts`:

```ts host-with-secrets.ts
import * as DomainCluster from '@alchemy.run/domain/EffectCluster';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as ClusterDocker from '@alchemy.run/effect-cluster/Docker';
import * as Layer from 'effect/Layer';
import { resources, Shop } from './shop.ts';
import { SignedInLive } from './sign-in.ts';
import { StoreLive } from './store.ts';
import { VaultLive } from './vault.ts';

export const Database = ClusterDocker.Database('Records');
const Runners = ClusterDocker.SwarmPool('Runners', { replicas: 2 }).pipe(
	Layer.provide(Database),
	Layer.merge(VaultLive)
);

const EventsLive = DomainCluster.layerEntities().pipe(
	Layer.provide(Cluster.layerObjectHost('Shop', { main: import.meta.url, pool: Runners }))
);

export default resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([EventsLive, StoreLive, VaultLive]),
	Layer.provideMerge(SignedInLive)
);
```

Without `VaultLive` at the pool no secret is saved, and "Delete for good" does not end. With files too, the pool also gets `FileSettings`.

Make the root key once with `openssl rand -base64 32`, and give it a name of letters, digits and hyphens. The first server that uses a name decides its key, and every other key under this name is refused.

- **Whoever loses the root key loses every secret.** Keep it apart from the backups of both databases.
- Back the keys up every day. The password of a record made after the last backup is lost with them.
- Remove each backup of the keys after 7 days. Events and keys restored together bring a deleted password back. Delete such a record again.
- To restore the keys, stop the servers, restore the whole table `vault_keys`, and start the servers. A project notes in `pilaster_secret_keys`, beside the tables of the records, that its keys have begun. While this note stands and `vault_keys` is empty, each secret field is closed, of a new record too. So no save begins a new table before the restore.
- A copy of the records beside an empty key database is closed for the same reason. Begin its table with [`restartSecrets`](#begin-the-keys-again).
- After a restore of the events alone, the record is back and its password is gone. Type a new one.
- A record whose key lies under a root key that the server does not have is closed too, and the other records stay open. The log names the record. Put the missing root key into `former`.
- Without the root key or its database the server starts, and all other fields save. The page and the form say that the server lacks its key, and the log names the setting that is missing.
- `layerSecretsMemory(Redacted.make('a root key'))` from the same path keeps the keys in memory, for tests and a demo. They are gone when the server stops.
- Keys in another place, such as `HostKeyStore` of Domain, do not work with `Admin.Secret` yet.

A new root key changes no record and no history:

```ts change-root-key.ts
import * as Config from 'effect/Config';
import { layerSecrets, rewrapSecrets } from 'pilaster/domain/secrets';
import { keys } from './vault.ts';

const both = {
	...keys,
	root: { name: '2028', key: Config.Redacted('VAULT_ROOT_KEY_2028') },
	former: [keys.root]
};
export const NextVaultLive = layerSecrets(both);
export const changeRootKey = rewrapSecrets(both);
```

1. Deploy `NextVaultLive` on every server. Until all have it, the older ones cannot open what a newer one has saved.
2. Open the page of a record with a secret once, then run `changeRootKey`. It answers `moved`, how many keys are `left`, and `one` of them.
3. Run it again after 7 days, when no backup needs the former key. With 0 `left`, take the former key out of `former`.

For a lost root key, `forgetSecrets('2027', setup)` removes the keys under it, so that people can type new passwords. The first call removes nothing and fails with the number of records whose secrets will be lost for good. `forgetSecrets('2027', setup, { removes: 3 })` removes the keys of exactly 3 records and refuses every other number.

It refuses a name whose key in `setup` still opens. It can check the keys of `setup` alone, so make sure that no other server has the key. While the database does not answer, it changes nothing.

### Begin the keys again

For a lost table without a backup, `restartSecrets` begins a new one, so that people can type new passwords. It reads the note and counts the records in the tables of the resources, so it needs `StoreLive` too:

```ts restart-secrets.ts
import * as Effect from 'effect/Effect';
import { restartSecrets } from 'pilaster/domain/secrets';
import { resources } from './shop.ts';
import { StoreLive } from './store.ts';
import { keys } from './vault.ts';

export const restart = restartSecrets(resources, keys).pipe(Effect.provide(StoreLive));
```

This call changes nothing and fails with the number of records that have a secret. `restartSecrets(resources, keys, { loses: 3 })` gives up the secrets of exactly 3 records for good. It refuses every other number, and a table that has a key.

The number is too low while the table of a resource [fills](#change-a-schema), so wait until its list is full. It leaves out what an aggregate of your own seals with `Domain.Sealed`: with such values alone, the call asks for `{ loses: 0 }`, and they are lost too.

## Where a run stands

An [action on many records](actions.md#run-it-on-many-records) keeps its records in `pilaster_runs` and `pilaster_run_lines`, beside the tables of your resources. The server makes both at the first request. The start and the cancel of a run are events of `PilasterRun`.

A later deploy stops each runner, and Docker kills it 10 seconds later. Its records then stand for up to 45 seconds, until another runner takes them over. In a deploy of the whole shop, the longest wait was 51 seconds. A save waits for that long, and every saved change stays. A run goes on by itself after the pause.

A [work](actions.md#work-that-takes-minutes) has a row in `pilaster_runs` too, with its progress, and with its text or the name of its file. `pilaster_run_steps` has the answers of its steps, and the [storage of your files](files.md#files-of-a-work) has the file.

Seven days after the end the server deletes these rows and the file, and it clears the filter, the inputs and the name from the events. Your model needs `rewrites` of `Records.all` for that, also in a release without such an action.

## Where an import stands

An [import](import.md) is a run with an ID that begins with `import-`. Its values stand in these places:

| Place                                                              | Until when                                                       |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| the events of `PilasterImportPart`, one stream for each part       | the server has written the part into the lines, or the run ended |
| `pilaster_run_lines`, for a row that went in                       | the row is done                                                  |
| `pilaster_run_lines`, for a row that stayed out                    | 7 days after the end, with its cells and its reason              |
| the names of the file and of its columns, in the events of the run | 7 days after the end                                             |

`PilasterImports` has one stream for each resource, with the IDs of the imports at work. A [deletion for good](#delete-a-record-for-good) reads it and waits until each part that has arrived is empty. It then clears each line that has the ID of the record, that met the record, or that has the same key as a line of it. A line can keep the key for up to 7 days in three cases: the record was deleted between two parts of the file, more than 10 lines share the key, or more than 500 records do.

A person can delete a record while a file with its values is on their own disk. The next import of this file makes a new record when its rows have no ID, and leaves the row out when it has the ID of the deleted one.

Your model needs `aggregates` and `rewrites` of `Records.all` for that.

## Where pins and saved views stand

Pins and saved views are events of `PilasterDesk`, one stream per person. They have no table. A person has at most 30 pins and 200 views.

Domain folds the stream into one event after every 50 changes. After each view that is saved or removed, the server folds it at once, and the earlier search and filter leave the database within seconds. A backup from before still has them.

Your model needs `policies`, `compactions` and `rewrites` of `Records.all` for that. [Rights](rights.md#when-a-person-leaves) has the way to delete the stream of one person.

## Where notices stand

The table `pilaster_notices` has a row for each [notice](notices.md): its `id`, its time, its text, what it opens, and the right or the person it goes to. A notice to 80 people is one row. The server makes the table at the first request.

`PilasterOldNotices` runs once for each day with a notice. It waits until 91 days after the end of this day, and then deletes the notices of this day and of the days before.

What a person has read or removed stands in the events of `PilasterNoticeMarks`, one stream for each person. In place of its `id`, a notice has a key there, made of its time and random letters. The last 2,000 keys to the person stay, and the last 2,000 to their rights. A notice older than these leaves the list of this person.

Your model needs `aggregates`, `sagas`, `compactions` and `rewrites` of `Records.all` for that.

## Where shared views stand

The [views that a team shares](resources.md#views-that-a-team-shares) are events of `PilasterTeam`, one stream for the whole panel. They have no table. A panel has at most 200 of them. Each has the `id` and the name of the person who saved it last, and the time.

The server folds the stream into one event after each change. The earlier search, the earlier filters and the text of a removed view leave the database within seconds. A backup from before still has them.

Your model needs `aggregates`, `decisions`, `policies` and `compactions` of `Records.all` for that. `Records.Desk.forget` takes the `id` and the name of a person off the views, and the views stay.

## Where the names of those who edit stand

The table `pilaster_here` has a row for each tab with the form of a record open: the `id` and the name of the person, the tab, the resource, the record, and the end of the row. A person who only reads has no row. The server makes the table at the first of these requests.

A row ends after 75 seconds, or after 150 for a hidden tab with typed input, unless the tab asks again. No answer has a row that has ended, and the server deletes it within 150 seconds more. Each server looks every 150 seconds, and so deletes the rows of a server that has stopped too. A person has at most 20 rows, and the oldest goes first.

The table is `UNLOGGED`. Postgres writes no row of it to the write-ahead log, and it empties the table after a crash. A `pg_dump` has the rows of that moment, unless you pass `--exclude-table-data=pilaster_here`.

`RecordStore.layerMemory` keeps the same in the memory of the process.

## Delete a record for good

`deletes` on an aggregate takes the right to delete its records. A person who has it can delete an archived record. An active one is refused. With [`archives: false`](actions.md#archive-with-a-rule-of-your-own), your own action has to archive the record first.

```ts guests.ts
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn, type CurrentPerson } from './session.ts';

export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}

export class MayDelete extends RpcMiddleware.Service<MayDelete, { requires: CurrentPerson }>()(
	'MayDelete',
	{ error: NotAllowed }
) {}

const Guest = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty())
});

export class GuestRecord extends Records.Aggregate('Guest', {
	schema: Guest,
	right: SignedIn,
	deletes: MayDelete
}) {}

export class Guests extends Records.Resource('Guests', {
	from: GuestRecord,
	right: SignedIn,
	title: 'name',
	onMany: ['Archive', 'Restore', 'Delete']
}) {}
```

The layer of `MayDelete` and `holds` say who has the right, as in [Rights](rights.md).

`DeleteGuest` answers at once, and from then on the record reads "Deleted". The server then removes the values: it puts `GuestEmptied`, with the ID alone, in the place of each event that held the record, waits for every view and table, deletes the rows from the tables of each `version`, and empties the lines of runs. It also removes the text, the file and the answers of steps of each [work](actions.md#work-that-takes-minutes) that read this resource, and a work that is still reading starts again. A record with [files](files.md#what-happens-to-a-file-that-nobody-names) loses its folder first, and each [notice](notices.md) that opens the record goes before that. A notice that opens a lens, a page or nothing stays for up to 92 days, also when its text names the record. `GuestErased` is the last event, and it stands only when nothing is left. A server that stops in between goes on after its start, and once an hour it looks for a deletion that got stuck. The log names each record whose removal failed. A second `DeleteGuest` on such a record starts the removal again.

The [links](resources.md#link-two-records) of the record go with it. Each gets `SupplyDeleted`, and `SupplyEmptied` with the ID of the link and of its two records takes the place of its earlier events. The server finds them in a list that every link is written into, and it asks the table of each `version` for links that a script wrote with a plain `import`. A link that no table has read yet stays with its values, so write links with [`bring`](resources.md#bring-links-from-another-system). The ID of a link holds the IDs of both records and stays for good.

A link has a second table, `SupplyPast`, for the [histories of its two records](resources.md#links-in-the-history): a row for each event with the values of that time, and one with the values of today. The deletion empties it as well. One row stays for each link that stood until then, with the IDs, the time and the person who deleted the record, and after a higher `version` also rows with the IDs alone.

The server keeps two small tables for that. `pilaster_tables` has the name of each table that a resource ever had, and `pilaster_deletions` the ID of each deleted record with the ID of the person who deleted it. Give a resource no name that a resource over another aggregate had before, or its runs leave out each record that has the ID of a deleted one.

A record with a [secret](fields.md#a-secret) loses its key after its values. Once an hour and at its start, the server removes a key that a backup brought back for a deleted record. A failure stands in the log.

The events, the records that point at it and `pilaster_deletions` keep the ID for good, and a new record cannot take it. Make IDs without personal data, so no name and no email address.

Your model needs `policies`, `rewrites` and `projections` of `Records.all` for that. Put your own policy beside them, or the page does not start:

```ts farewell.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { GuestRecord, Guests } from './guests.ts';
import { Records } from './records.ts';

const resources = Records.all(Guests);

class Farewell extends Domain.Policy('Farewell', {
	from: GuestRecord,
	on: [GuestRecord.Deleted]
}) {}

export const FarewellLive = Farewell.toLayer(
	Effect.succeed(({ event }) => Effect.logInfo(`${event.id} is gone`))
);

class Hotel extends Domain.Model('Hotel', {
	...resources,
	policies: [...resources.policies, Farewell]
}) {}

export class HotelApi extends Domain.Api('HotelApi', { model: Hotel }) {}
```

### A table or a view of your own

A projection or a view that reads an event of the record also hears `Emptied` and lets go of the values there. `rewrite` answers for the events that changed.

```ts arrivals.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { GuestRecord } from './guests.ts';

const names = new Map<string, string>();

export class Arrivals extends Domain.Projection('Arrivals', {
	from: [GuestRecord],
	key: Schema.String,
	keyOf: { Guest: ({ event }) => ('record' in event ? event.record.id : event.id) },
	on: [GuestRecord.Created, GuestRecord.Emptied]
}) {}

export const ArrivalsLive = Arrivals.toLayer(
	Effect.succeed({
		write: (batch) =>
			Effect.sync(() => {
				for (const { event } of batch)
					if ('record' in event) names.set(event.record.id, event.record.name);
					else names.delete(event.id);
			}),
		rewrite: () => Effect.void
	})
);
```

To fill such a table again, give the projection a new name, such as `Arrivals1`, in place of a `version`. Leave the former projection or view in the model beside the new one. A deletion reaches what Domain stores under the former name only as long as it stands there. Take the ID of the record as its key, and no value of it.

### Copies that live longer

| Copy                                                                                                  | How long it stays                                          | What to do                                                                                          |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| the reply of a command of your own, in its receipt                                                    | 30 days on Effect Cluster                                  | reply with IDs. The generated commands do                                                           |
| the key of a [file](files.md), which has the ID of the record, in the receipt of its announcement     | 30 days on Effect Cluster                                  | nothing, the file itself is gone. Make IDs without personal data                                    |
| a short hash of each value of a [`unique`](fields.md#one-value-one-record) field                      | for good                                                   | nothing. Who reads the database can check whether a record had an address that they know            |
| an event in the queue of a policy of your own                                                         | until this policy succeeds                                 | repair a policy that keeps failing                                                                  |
| the input of a saga of your own, and the answers of its steps                                         | for good                                                   | start it with IDs alone, and let each step answer with IDs                                          |
| the search and the filters of a saved view                                                            | until its person removes it                                | ask this person to remove the view, it may hold a name                                              |
| the search and the filters of a [shared view](resources.md#views-that-a-team-shares)                  | until somebody removes it                                  | remove it with `Records.Team.forget`, it may hold a name                                            |
| the search, the filters and the typed input of a run                                                  | 7 days after its end                                       | wait, each may hold a value                                                                         |
| the inputs of a [work](actions.md#work-that-takes-minutes)                                            | 7 days after its end                                       | wait, each may hold a value                                                                         |
| the text, the file and the answers of steps of a work, over records of another resource               | 7 days after its end                                       | copy no value of one resource into the report over another                                          |
| a file of a work that a person has saved                                                              | until this person removes it                               | ask them                                                                                            |
| a value in the [refusal](actions.md#run-it-on-many-records) of a run over records of another resource | 7 days after its end                                       | give your rejections IDs and no values                                                              |
| a table or a view of your own with a `version` of Domain, or with a key made from a value             | until you remove it                                        | a new name in place of the `version`, with the former one still in the model, and the ID as the key |
| the dead rows, the log and the backups of Postgres                                                    | until the next vacuum, and as long as you keep the backups | keep backups for a limited time                                                                     |

## Change a schema

A table has a column for each field. After a change of the schema, the old table does not fit, and the server says so in its log with `TableUnfit`. The list fails, and so does each list with a relation to it. Two steps bring them back:

1. Give a new field a first value, because the old events do not have it. Without one, the list lacks the records from before, and the log names each of them.
2. Raise `version` of the resource by one.

```ts tools.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

export const Tool = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	pieces: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1)))
});

export class ToolRecord extends Records.Aggregate('Tool', {
	schema: Tool,
	right: SignedIn
}) {}

export class Tools extends Records.Resource('Tools', {
	from: ToolRecord,
	version: 1,
	right: SignedIn,
	title: 'name'
}) {}
```

The server makes the table `Tools.1` and fills it from the events of each record. Until it is full, the list has fewer records, and nobody can [export](resources.md#export-a-list) it or save a new value in a [`unique`](fields.md#one-value-one-record) field. The server logs each record that the new schema cannot read. The list lacks this record, and both stay closed, until each new field has a first value. The page of a listed record can say for a moment that it does not exist. A [link](resources.md#links-in-the-history) gets `SupplyPast.1` beside `Supplies.1`. The old table `Tools` stays as it was. Drop it when no server reads it any more, because it keeps the rows of all records.

Never lower the number. The same steps apply after a new language in `Admin.Languages`, and after a change of the function `record` in `Records.ByHand`. An update of the admin that adds or renames a column needs step 2 alone. `archivedAt`, `archivedBy`, `createdAt` and `changedAt` are such columns: raise `version` of each resource over a `Records.Aggregate` or a `Records.Link`, and the new table has them for the earlier records too.

A list over `Records.ByHand` needs a pause when its number changes, upwards and on the way back. Let nobody save in it. Wait until the running release has delivered each save, stop all its servers, and then start the other release. This query answers 0 once the saves of the aggregate `Part` are delivered:

```sql
SELECT count(*) FROM alchemy_domain_objects
WHERE object LIKE '%.PartAggregate/%' AND key LIKE 'outbox:%';
```

The other release cannot deliver a save that is left. The page of its record, the list and the exports then stay as they were, also after later changes of this record.

### Rename a field

For another word on the screen, set the `title` of the field and keep its name. For another name in the code, take two releases and a script. Here `topic` of a lesson becomes `subject`.

The first release has both fields. `subject` gets an empty first value, `readOnly` closes `topic` to everybody, and `version` goes up by one:

```ts lessons.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Lesson = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	topic: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	subject: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')))
});

export class LessonRecord extends Records.Aggregate('Lesson', {
	schema: Lesson,
	right: SignedIn,
	access: { topic: { readOnly: () => true } }
}) {}

export class Lessons extends Records.Resource('Lessons', {
	from: LessonRecord,
	version: 1,
	right: SignedIn,
	title: 'name'
}) {}

export const resources = Records.all(Lessons);
export class School extends Domain.Model('School', resources) {}
export class SchoolApi extends Domain.Api('SchoolApi', { model: School }) {}
```

The script copies each topic into an empty subject, and a subject that somebody typed stays. An archived lesson takes no change, so the script restores it first and archives it again:

```ts copy-topics.ts
import * as Effect from 'effect/Effect';
import { SchoolApi } from './lessons.ts';

export const copyTopics = Effect.gen(function* () {
	const school = yield* SchoolApi.Client;
	let copied = 0;
	let after: string | null = null;
	do {
		const page: Effect.Success<ReturnType<typeof school.LessonPage>> = yield* school.LessonPage({
			search: '',
			filters: { archived: [false, true] },
			sort: { by: 'id', descending: false },
			take: 100,
			after
		});
		for (const { record } of page.entries) {
			const { id, topic, subject, archived, revision = 1 } = record;
			if (topic === '' || subject !== '') continue;
			if (archived) yield* school.RestoreLesson({ id });
			yield* school.UpdateLesson({ id, revision, changes: { subject: topic } });
			if (archived) yield* school.ArchiveLesson({ id });
			copied += 1;
		}
		after = page.next;
	} while (after !== null);
	return copied;
});
```

1. Deploy the first release, and wait until the list is full.
2. [Run the script](import.md#run-a-script) until it answers 0. Each copy is an entry in the history of its lesson.
3. Take `topic` and its rule out of the code, raise `version` again, and deploy the second release. `subject` keeps its first value, because the events from before the script lack it.

### When a check gets stricter

A release can ask more of a field, such as a name that is never empty or a number above 0. The new check holds for each value that somebody writes once the last server of the older release has stopped. A stored value stays as it is, and `version` stays too:

- The lists, the filters, the sums, the exports and the page of the record show the old value.
- A person changes another field, moves the record in the calendar, archives it, restores it and deletes it. This works too when the old value is hidden from them or closed to them.
- A person who changes the field itself reads at the field what the new check asks for. So does an import, a script and an agent.
- A check over several fields speaks when a change touches one of the fields that it reads. When it throws over an old value that the field refuses, the save goes on without this check.
- "Duplicate" shows the old values in the form, and the person corrects them before they save.
- In a list of parts, references or keys, an entry that somebody adds or changes has to fit. The others stay. A check over the whole list, such as one that takes each code once, is silent while the stored list breaks it already.
- "Undo" and "Go back to this" would write the old value anew. So the last change stays, and the message says what the old value lacks.

This script finds the records whose values the new schema refuses. It also finds the empty ones, which the list no longer filters once the field refuses them. Put it into the new release, and run it on the database of the running one before the deploy. It reads the table with the number of the running release, such as `Tools.1`, with the archived records:

```ts old-tools.ts
import { PgClient } from '@effect/sql-pg';
import * as Cause from 'effect/Cause';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { SqlClient } from 'effect/sql/SqlClient';
import { Tool } from './tools.ts';

const read = Schema.decodeUnknownEffect(Tool, { errors: 'all' });

const findOldTools = Effect.gen(function* () {
	const sql = yield* SqlClient;
	const rows = yield* sql<{ readonly id: string; readonly row: unknown }>`
		SELECT id, row FROM "Tools" WHERE row IS NOT NULL ORDER BY id`;
	for (const { id, row } of rows)
		yield* Effect.catchCause(read(row), (cause) =>
			Effect.sync(() => console.log(id, String(Cause.squash(cause))))
		);
});

const DatabaseLive = PgClient.layerConfig({ url: Config.Redacted('CLUSTER_DATABASE_URL') });

await Effect.runPromise(findOldTools.pipe(Effect.provide(DatabaseLive)));
```

It names each record with its fields, such as `t-7 SchemaError(Expected a value with a length of at least 1 at ["name"])`. When a check throws over a record, its line has the error, such as `t-8 TypeError: Cannot read properties of undefined`. Correct them on their pages, with an [import](import.md) that has their IDs, or with a [run over many](actions.md#run-it-on-many-records). Restore an archived one first.

The table holds no text of a [secret](fields.md#a-secret). When `Tool` has one, such as `password`, read the rows with `Tool.mapFields(Struct.omit(['password']), { unsafePreserveChecks: true })`, where `Struct` comes from `effect/Struct`.

A change of the type is more than a check: a text becomes a number, a choice loses a value, or a new field has no first value. The server cannot read such a record any more. The script names it too, with "Missing key" for a field without a first value. Raise `version`, so that the list lacks these records alone. The address of such a record answers "Internal server error", and a run that somebody started over it ends and counts it as failed.

A [`Domain.Decision` of your own](actions.md#a-rule-over-other-records) that records `ToolRecord.Created` or `ToolRecord.Updated` passes the checks of the schema by. Give its `input` the fields of the schema, such as `name: Tool.fields.name`.

### After a rollback

An older release writes its changes into the older table alone. When the newer release starts again, its server compares each table with the events and writes the rows that are missing or old. It does the same after a deploy with several runners, where an older one served beside a newer one. Afterwards it looks for records that were saved in between: each second in the first five minutes after its start, then every 30 seconds, and at the start of each export. During a deploy, a save can reach the list with such a look, so it can take 30 seconds on a server that has run for longer.

A record can have an event that the older release does not know, for example of a new action. The older release leaves this event out. Its list and its exports have the record with what the other events say, and the log names it once. When such an action hides a record from somebody, they can see it in the list of the older release. The newer release completes the row when it starts again.

An event like this can still wait in the queue of its record when the newer release goes back. This happens with and without a raised `version`. A change of this record on the older release then reaches the list with the next look. The person who made it sees it in the row at once. After ten seconds their list says "Saved. The list is not up to date yet.", because its order, its filters and its counts can still be the old ones. The list reads again every two seconds, and the notice goes a minute after the save. Another list that this person opens shows its rows without this wait, with the same notice. An export waits for the change, for a minute at most, and never leaves it out without a word. All other records, lists and exports work. A record with such an event that somebody deletes for good leaves the lists and the exports. Its values stay in the events until the newer release runs again and ends the deletion.

The server finds the events when they stand in the same database as the tables, as in the shop above. A list over `Records.ByHand` is left out, because its pages read a log that Domain fills. Raise `version` of such a resource by one after each way back, with the [pause](#change-a-schema) that it needs.

On a release without `deletes`, the address of a deleted record answers "Internal server error". The lists and all other records work. A deletion that had not ended goes on once a release with `deletes` starts again.

On a release without [`ordered`](resources.md#an-order-that-people-make), the address of a record that a person has moved answers "Internal server error", and the log says `Unknown event 'CourseReordered'`. The lists, all other records and each save work. Delete no record that a person has moved until the newer release runs again: the older one says it is deleted, and its values stay until the newer one ends the deletion. The places stay in the events. Raise `version` once the newer release runs again: each record stands where people put it, and one that the older release made stands at the end.

A release without a [link](resources.md#link-two-records) does not know that a record has any. When it deletes the record for good, the values of the links stay, and the newer release does not remove them later. Delete no record of the two resources until the newer release runs again.

A release without the [histories of links](resources.md#links-in-the-history) writes nothing into `SupplyPast`. Once the newer release runs again, raise `version` of each link. Until you do, a history lacks what happened in between, and a person reads entries about a link that has been hidden from them since. A deletion for good on the older release leaves streams and rows with the IDs of its links, and none of their values.

On a release without any [file field](files.md#what-happens-to-a-file-that-nobody-names), the deletion for good of a record with an announced file does not end, and the log says `Unknown event 'ToolFileRequested'`. Go back to a release that has one file field at least, or keep one and hide it with `access`.

A release without [works](actions.md#work-that-takes-minutes) deletes a record for good and leaves the text and the file of a work that read it. After 7 days it forgets the work, and its file under `works/` stays until you remove it by hand. The newer release removes the answers of its steps when it starts.

A release from before the pages could [save a view](resources.md#views-that-a-person-saves) does not know the columns and the lens of a view. It drops both from the views of a person as soon as this person changes a pin there.

A release without [notices](notices.md) deletes a record for good and leaves its notices. The newer release removes these when a person opens the page. `Records.Desk.forget` on the older release leaves the notices to this person and what they read. Call it again on the newer one.

A release without [shared views](#where-shared-views-stand) leaves the name of a person on them when you call `Records.Desk.forget`. Once the newer release runs again, call it again for each person who left in between.

Bring a [secret](fields.md#a-secret) in two releases. The first closes the field for everybody with `readOnly: () => true` in `access`, and the second opens it and adds `reveals`. One release back then keeps each password and reads the history. On a release without the field, a change writes the record without its password, the page of a record whose secret somebody has read answers "Internal server error", and its deletion ends only once the newer release runs again.
