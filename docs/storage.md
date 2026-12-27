# Storage

The admin has two stores:

- **The events.** Domain keeps each change of a record as an event. They are the truth, and they never change.
- **The tables.** Each resource has one table, filled from the events. The list, the search, the filters and the counts read it.

## In memory

`Domain.InMemory` and `RecordStore.layerMemory` keep both in the server's memory. They fit tests and a first look. Everything is gone after a restart.

```ts src/server.ts
const ShopLive = Shop.layer(resources.layer).pipe(
	Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
	Layer.provideMerge(SignedInLive)
);
```

## The tables in Postgres

Install `@effect/sql-pg` in the version of your Effect, and put `layerPostgres` in place of `RecordStore.layerMemory`. The server makes the tables and their indexes at the first request.

```ts store.ts
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import { layerPostgres } from 'admin-panel/domain/postgres';

export const StoreLive = layerPostgres(
	PgClient.layerConfig({ url: Config.Redacted('DATABASE_URL') })
);
```

## The events on a host

Domain has a layer for each of its hosts, and one of them stands in place of `Domain.InMemory`. The admin is tested on [Effect Cluster](https://alchemy.run/domain/effect-cluster), which keeps the events in Postgres. Domain also runs on Cloudflare and on Rivet.

## Change a schema

A table has a column for each field. After a change of the schema, the old table does not fit, and the server says so in its log with `TableUnfit`. Two steps bring the list back:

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

The server makes the table `Tools.1` and fills it from all events. Until it is full, the list has fewer records. The old table `Tools` stays as it was. Drop it when no server reads it any more.

Never lower the number. The same steps apply after a new language in `Admin.Languages`, and after a change of the function `record` in `Records.ByHand`.
