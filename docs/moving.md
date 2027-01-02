# Bring the old data over

A script on your server brings the rows of an existing database into Pilaster. Each row keeps its ID, its times, its archive, its links and its files. The script can end at any moment and start again: a second run brings what is missing and changes nothing else.

For the rows of a CSV file, take the [import](import.md).

The project of this page is in [`examples/moving`](../examples/moving). It moves the teams and the members of an old club: a team names its lead, and a member names its team.

## Bring rows

Each aggregate has `bring`. It takes up to about 500 rows in one call:

```ts src/move.ts
const bringTeams = (rows: readonly OldTeam[], before?: Moved) =>
	TeamRecord.bring(
		rows.map(({ id, name, lead, place, made, changed }) => ({
			id: String(id),
			name,
			leadId: lead === null ? null : String(lead),
			listPlace: place,
			createdAt: made,
			changedAt: changed
		})),
		{ ...MOVE, before }
	);
```

A row has the fields of the schema and these:

| Field        | What it takes                                                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | a text of 1 to 400 characters                                                                                                           |
| `createdAt`  | when the old system made the row, in milliseconds since 1970                                                                            |
| `changedAt`  | when it last changed the row, at `createdAt` or later. Leave it out, or give `null`, when the row never changed                         |
| `archivedAt` | when it put the row away, at `changedAt` or later. The record is then archived. An aggregate with `archives: false` takes none          |
| `listPlace`  | the place in the order, a whole number from 0. An [`ordered`](resources.md#an-order-that-people-make) aggregate asks for it in each row |

A row stays out when its three times are in another order, or lie ahead of the clock of the server. When the old system touched a row after it put the row away, leave `changedAt` out.

A field with a default may stay out. `bring` reads the values as the schema has them after decoding.

When the aggregate has [`when`](resources.md#fill-in-a-field-only-while-it-is-in-use), a row stays out with its reason while it has a value for a field out of use other than its fixed one, or lacks one that is needed.

When the aggregate has [`unique`](fields.md#one-value-one-record), a row stays out with its reason while another record has its value. Of two rows with the same value, the second one stays out, also when the first one does. The script holds the value for an hour while it writes the row, and its clock ends this hour, so it has to be right. After a script that stopped halfway, a person can take such a value once the hour is over, and the script itself can go on at once. The hour counts too when two scripts bring a row with the same ID at once and both leave it out. While the list [fills](fields.md#while-the-list-fills), the script waits for up to a minute. Then it leaves the rows with such a value out, and you start it again.

When the aggregate has [`derives`](fields.md#copy-a-field-of-a-chosen-record), `bring` copies nothing. Give the row its copies, because the old system knows what was true then.

`commandId` names the move, and `by` is the name that the history shows:

```ts src/move.ts
const MOVE = {
	commandId: 'move from the old club',
	by: { id: 'move', name: 'Move from the old club' }
};
```

`bring` works with the rights of your server. It asks for no session and no right, and it leaves out [`offers`](fields.md) and [`access`](rights.md), because both depend on the person. Two rows that name one room both go in, also when `offers` gives a room to one booking alone. The API has no command for it, so no browser and no agent reaches it.

## Read page by page

The script reads 500 rows, brings them, and reads on after the last ID. It hands each answer to the next call as `before`:

```ts src/move.ts
const eachPage = Effect.fn(function* <Row extends { readonly id: number }, E, R, E2, R2>(
	pageAfter: (id: number) => Effect.Effect<readonly Row[], E, R>,
	bring: (rows: readonly Row[], before?: Moved) => Effect.Effect<Moved, E2, R2>,
	start?: Moved
) {
	let moved = start;
	let rows = yield* pageAfter(0);
	while (rows.length > 0) {
		moved = yield* bring(rows, moved);
		rows = yield* pageAfter(rows.at(-1)?.id ?? 0);
	}
	return moved;
});

export const move = Effect.gen(function* () {
	const teams = yield* eachPage(teamsAfter, bringTeams);
	return yield* eachPage(membersAfter, bringMembers, teams);
});
```

Hand the last answer of one table to the first call of the next one too. The last answer says how the whole move went:

| Part      | What it has                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brought` | how many records this run wrote                                                                                                                         |
| `left`    | each row that stayed out, with the aggregate, the ID, the fields and the reason                                                                         |
| `differs` | each record that was there already with other values, with the names of these fields. Of two rows with one ID the first goes in, and the second is here |

A row that stays out stops no other row. Correct it in the old database, or in the script, and start the script again.

## Which table goes first

Start with the table that the others name. The members name their team, so the teams go first.

A row that names a record that is still to come waits. It is in `left` until a later call with this answer as `before` brings the record. Then both go in. Two rows that name each other go in together, also from two tables: here a team waits for its lead, and the lead waits for the team.

With the tables in the other order the move ends the same, and every row of the first table waits in the memory of the script until its team comes.

After the last call, the rows that still wait name a record that is nowhere, that stayed out itself, or that was [deleted for good](storage.md#delete-a-record-for-good). A row may name an archived record. A row also waits when a person made its target in the admin during the move, and the next run brings it.

## Keep the ID

A number becomes a text: `String(id)`. When the key of the old table has two columns, join them with a sign that neither has, such as `${order}-${line}`. When two old tables go into one aggregate, put the name of the table in front: `guest-12`, `member-12`.

Take the ID from the old key alone, so that it is the same in every run. With a random ID, or with the number of the row in the page, a second run brings every row twice.

## Bring the files

Put the file into the storage first, in the folder of its record, and name it in the row. Make the key from the old ID, so a second run finds the same file:

```ts src/move.ts
const badgeOf = Effect.fn(function* (id: string, content: Uint8Array | null) {
	if (!content) return null;
	const file = { key: `${folderOf('Member', id)}/badge`, type: 'image/svg+xml' };
	const members = yield* MemberRecord;
	if ((yield* members.get(id)) === null) {
		const files = yield* FileWriter;
		yield* files.write({ ...file, content: Stream.make(content) });
	}
	return { ...file, name: 'badge.svg', size: content.length };
});
```

- `get` answers `null` while the record is new. Ask it before you write: a record that was deleted for good has no files any more, and a file that you write there stays.
- The first word of `folderOf` is the name of the aggregate.
- `bring` looks for each file in the storage. A row stays out when the file is missing, has another type or size, or does not fit the field.
- A picture with a small copy needs the copy under the same key with the ending `.small`, as `image/jpeg` of up to 200 kB.
- A picture comes in as it is, also when its field names another [shape](files.md#a-picture-in-one-shape). The form shows its middle, and a press on the picture shows all of it.
- A field that takes several files holds each one in a part. Give each a key of its own, such as `badge-1`.
- The file of a row that stays out waits in the storage for the next run. When you give the row up, remove its file with `remove` of `FileWriter`.

## Start it

The script needs the layer of your model, the storage for files, and the old database. Try it in memory first:

```sh
OLD_DATABASE_URL=postgres://… node src/try.ts
```

[`try.ts`](../examples/moving/src/try.ts) reads the old database, brings every row into memory, and prints how many came in and which ones stay out. Your admin stays as it is.

The real move runs in your server, because the server has the [host](storage.md#in-postgres) that keeps the events. This is [`start.ts`](../examples/moving/src/start.ts):

```ts src/start.ts
const tell = Effect.fn(function* (moved?: Moved) {
	const left = moved?.left ?? [];
	const differs = moved?.differs ?? [];
	for (const { of, id, problems } of left) {
		const reasons = problems.map(({ fields, text }) => [...fields, text].join(': '));
		yield* Effect.logWarning(`${of} ${id} stayed out. ${reasons.join(' ')}`);
	}
	for (const { of, id, fields } of differs)
		yield* Effect.logWarning(
			`${of} ${id} has other values in the old database: ${fields.join(', ')}`
		);
	yield* Effect.logInfo(
		`The move has ended: ${moved?.brought ?? 0} brought, ${left.length} stayed out, ${differs.length} with other values`
	);
});

export const startMove = Effect.gen(function* () {
	const host = yield* ServerHost;
	const club = yield* Effect.context<Club>();
	const url = yield* Config.Redacted('OLD_DATABASE_URL');
	yield* host.run(
		move.pipe(
			Effect.provide(PgClient.layer({ url })),
			Effect.provideContext(club),
			Effect.flatMap(tell),
			Effect.catchCause((cause) => Effect.logError('The move broke off', cause))
		)
	);
});
```

The move writes the files too, so it needs the storage of the files beside the records. With the [`host.ts` for files](storage.md#files-beside-postgres), take `FilesLive` out of `Layer.provide` and hand it on with `Layer.provideMerge`:

```ts src/host.ts
export default resources.guards.pipe(
	Layer.provideMerge(Club.layer(resources.layer)),
	Layer.provide([EventsLive, StoreLive]),
	Layer.provideMerge(FilesLive),
	Layer.provideMerge(SignedInLive)
);
```

Without this line TypeScript names `FileWriter` at `service.ts`, which starts the move. It builds the layer once, and gives it to `startMove` and to the routes:

```ts src/service.ts
const setup = Effect.gen(function* () {
	const scope = yield* Scope.make();
	const club = yield* Layer.build(ClubLive).pipe(Scope.provide(scope));
	yield* Effect.provide(startMove, club);
	const web = Api.pipe(Layer.provide(Layer.succeedContext(club)));
	const fetch = yield* HttpRouter.toHttpEffect(web).pipe(Scope.provide(scope));
	return { fetch };
});
```

[`host.ts`](../examples/moving/src/host.ts) and [`service.ts`](../examples/moving/src/service.ts) of the example are whole, and their [`sign-in.ts`](../examples/moving/src/sign-in.ts) lets nobody in. Take the one of your project.

- The log has one line for each row that stayed out, with its fields and its reason, one for each row with other values, and the numbers at the end.
- Alchemy runs the setup of a service at the deploy too, in your terminal. `host.run` starts the move in the deployed server alone.
- The setup reads `OLD_DATABASE_URL`, so Alchemy hands the value of your terminal on to the server.
- When the server ends in the middle, the next start of the server starts the move again. Restart the server after "The move broke off".
- Two servers may run the move at once: each record goes in once, and both may count it in `brought`.
- Take the move out with the next release.

3,000 new rows took 130 seconds on a machine with four cores, with Postgres and one process beside each other. The second run took 1.2 seconds. Almost all of the first run is the host that saves the events, so measure with your own.

Bring the data before people work in the admin. A list follows a moment later, because it is filled from the events. After a server that ended in the middle, the lists get the rows that it was just writing up to a minute later.

## What a second run does

| The record           | What happens                                                           |
| -------------------- | ---------------------------------------------------------------------- |
| is missing           | it goes in                                                             |
| is there             | it stays as it is. When the row has other values, `differs` names them |
| was deleted for good | it stays deleted, and the answer leaves it out                         |

So the second run is also the check of the first one: `brought` is 0, and `left` and `differs` are empty.

A row that changed in the old database after the first run is in `differs`, and the record keeps its former values. Close the old system before the last run, or send such a change as a command.

A record goes in whole, with its archive and its last change, or stays out whole.

## What the history says

The old times are the times of the record: the list sorts by them, and the page shows them. The history has an entry for each time, with the name from `by`:

- "Created" at `createdAt`.
- "Changed" at `changedAt`. It names no field, because the old table has only the last values.
- "Archived" at `archivedAt`.

No [notice](notices.md) goes out, and no policy hears of a record that `bring` wrote.

## Links

[`bring` of a link](resources.md#bring-links-from-another-system) brings the pairs of a table between two others. Run it after both.
