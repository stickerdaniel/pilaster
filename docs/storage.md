# Storage

The admin has two stores:

- **The events.** Domain keeps each change of a record as an event. They are the truth, and they never change.
- **The tables.** Each resource has one table, filled from the events. The list, the search, the filters and the counts read it.

## In memory

`Domain.InMemory` and `RecordStore.layerMemory` keep both in the server's memory. They fit tests and a first look. Everything is gone after a restart.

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
bun add @alchemy.run/effect-cluster@2.0.0-beta.88 @alchemy.run/docker@2.0.0-beta.88 alchemy@2.0.0-beta.88 @effect/sql-pg@4.2.1 @effect/platform-bun@4.2.1
```

`store.ts` has the tables. The host sets `CLUSTER_DATABASE_URL`, and the server makes the tables and their indexes at the first request.

```ts store.ts
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import { layerPostgres } from 'pilaster/domain/postgres';

export const StoreLive = layerPostgres(
	PgClient.layerConfig({ url: Config.Redacted('CLUSTER_DATABASE_URL') })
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
import { OpenSession } from './sign-in.ts';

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
		const web = Layer.merge(OpenSession, Api).pipe(Layer.provide(ShopLive));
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

The server answers on port 3000. Serve the folder `dist` of `bunx vite build` with a web server, and pass `/api` on to this port.

## Where a run stands

An [action on many records](actions.md#run-it-on-many-records) keeps its records in `pilaster_runs` and `pilaster_run_lines`, beside the tables of your resources. The server makes both at the first request. The start and the cancel of a run are events of `PilasterRun`.

A runner that stops works for up to 15 seconds more and then gives its records back. Docker kills it after 10. This gives the runners of the example 20 seconds, and `docker service ls` has their name. Run it once after the first deploy.

```sh
docker service update --stop-grace-period 20s shop-local-runners
```

Seven days after the end the server deletes these rows, and it clears the filter, the inputs and the name from the events. Your model needs `rewrites` of `Records.all` for that, also in a release without such an action.

## Where pins and saved views stand

Pins and saved views are events of `PilasterDesk`, one stream per person. They have no table. A person has at most 30 pins and 200 views.

Domain folds the stream into one event after every 50 changes. After each view that is saved or removed, the server folds it at once, and the earlier search and filter leave the database within seconds. A backup from before still has them.

Your model needs `policies`, `compactions` and `rewrites` of `Records.all` for that. [Rights](rights.md#when-a-person-leaves) has the way to delete the stream of one person.

## Where the names of those who edit stand

The table `pilaster_here` has a row for each tab with the form of a record open: the `id` and the name of the person, the tab, the resource, the record, and the end of the row. A person who only reads has no row. The server makes the table at the first of these requests.

A row ends after 75 seconds, or after 150 for a hidden tab with typed input, unless the tab asks again. No answer has a row that has ended, and the server deletes it within 150 seconds more. Each server looks every 150 seconds, and so deletes the rows of a server that has stopped too. A person has at most 20 rows, and the oldest goes first.

The table is `UNLOGGED`. Postgres writes no row of it to the write-ahead log, and it empties the table after a crash. A `pg_dump` has the rows of that moment, unless you pass `--exclude-table-data=pilaster_here`.

`RecordStore.layerMemory` keeps the same in the memory of the process.

## Change a schema

A table has a column for each field. After a change of the schema, the old table does not fit, and the server says so in its log with `TableUnfit`. The list fails, and so does each list with a relation to it. Two steps bring them back:

1. Give a new field a first value, because the old events do not have it. Without one, the list stays empty, and the log repeats `backfill run-pass` for this resource.
2. Raise `version` of the resource by one.

```ts tools.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Tool = Schema.Struct({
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

The server makes the table `Tools.1` and fills it from all events. Until it is full, the list has fewer records. The page of a listed record can say for a moment that it does not exist. The old table `Tools` stays as it was. Drop it when no server reads it any more.

Never lower the number. The same steps apply after a new language in `Admin.Languages`, and after a change of the function `record` in `Records.ByHand`. An update of the admin that adds a column needs step 2 alone. `archivedAt` and `archivedBy` are such columns: raise `version` of each resource over a `Records.Aggregate`, and the new table has them for the earlier archives too.
