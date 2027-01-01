import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Domain from '@alchemy.run/domain';
import * as NodeServices from '@effect/platform-node/NodeServices';
import { PgClient } from '@effect/sql-pg';
import { ServerHost } from 'alchemy/Runtime/ServerHost';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Redacted from 'effect/Redacted';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { expect, test } from 'vitest';
import type { Moved } from './bringing.ts';
import { layerFolder } from './files/index.ts';
import { RecordStore } from './index.ts';
import { layerPostgres } from './postgres.ts';
import { endingBefore, type Ending } from './testing/ending.ts';
import { eventually } from './testing/erasing.ts';
import { writingTo } from './testing/log.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const EXAMPLE = join(import.meta.dirname, '../../../examples/moving/src');
const TEAMS = 40;
const MEMBERS = 520;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2015, 0, 1);
const MIDDLE = 5000;

interface Listed {
	readonly id: string;
	readonly revision?: number;
	readonly badge?: { readonly key: string } | null;
}
interface Asked {
	readonly search: string;
	readonly sort: { readonly by: string; readonly descending: boolean };
	readonly filters: object;
	readonly take: number;
	readonly after: string | null;
}
type Pages = (asked: Asked) => Effect.Effect<{
	readonly entries: ReadonlyArray<{ readonly record: Listed }>;
	readonly next: string | null;
}>;
interface Person {
	readonly TeamPage: Pages;
	readonly MemberPage: Pages;
	readonly MemberFile: (file: { readonly id: string; readonly key: string }) => Effect.Effect<{
		readonly name: string;
	}>;
}
interface Example {
	readonly move: Effect.Effect<Moved, unknown>;
	readonly startMove: Effect.Effect<void>;
	readonly resources: { readonly guards: Layer.Layer<never>; readonly layer: Layer.Layer<never> };
	readonly Club: Domain.Model.Any & {
		readonly layer: (rows: Layer.Layer<never>) => Layer.Layer<never>;
	};
	readonly ClubApi: { readonly clientInProcess: Effect.Effect<Person, never, Scope.Scope> };
	readonly SignedIn: Parameters<typeof RpcMiddleware.layerClient>[0];
	readonly CurrentPerson: typeof Scope.Scope;
}

const stand = (rows: readonly Listed[]) =>
	rows.map(({ id, revision }) => `${id}/${revision}`).join();
const untilThere = (listed: Effect.Effect<readonly Listed[]>, wanted: readonly Listed[]) =>
	eventually(listed, (found) => stand(found) === stand(wanted), '120 seconds');

const loadExample = async (): Promise<Example> => {
	const files = ['move.ts', 'start.ts', 'club.ts', 'session.ts'].map((file) => join(EXAMPLE, file));
	return Object.assign({}, ...(await Promise.all(files.map((file) => import(file)))));
};

const fillOldClub = Effect.fn(function* (teams: number, members: number) {
	const sql = yield* SqlClient;
	yield* sql`CREATE TABLE teams (id integer PRIMARY KEY, name text, lead_id integer,
		place integer, created_at timestamptz, updated_at timestamptz)`;
	yield* sql`CREATE TABLE members (id integer PRIMARY KEY, name text, team_id integer,
		badge bytea, created_at timestamptz, updated_at timestamptz, left_at timestamptz)`;
	yield* sql`INSERT INTO teams
		SELECT id, 'Team ' || id, CASE WHEN id % 4 > 0 THEN id * 13 END, ${teams}::int - id, made,
			CASE WHEN id % 3 = 0 THEN made + interval '1 day' END
		FROM generate_series(1, ${teams}::int) id,
			LATERAL (SELECT timestamptz '2015-01-01 00:00Z' + id * interval '1 hour' AS made) times`;
	yield* sql`INSERT INTO members
		SELECT id, 'Member ' || id, 1 + id * 7 % ${teams}::int,
			CASE WHEN id % 10 = 0 THEN convert_to('<svg id="m' || id || '"/>', 'UTF8') END,
			made, CASE WHEN id % 5 = 0 THEN made + interval '1 day' END,
			CASE WHEN id % 6 = 0 THEN made + interval '2 days' END
		FROM generate_series(1, ${members}::int) id,
			LATERAL (SELECT timestamptz '2015-01-01 00:00Z' + id * interval '1 hour' AS made) times`;
	yield* sql`INSERT INTO members (id, name, team_id, created_at) VALUES
		(9001, '', 1, now() - interval '1 year'), (9002, 'Lost', 777, now() - interval '1 year')`;
});

const oldTeams = Array.from({ length: TEAMS }, (_, index) => {
	const id = TEAMS - index;
	const createdAt = START + id * HOUR;
	return {
		id: String(id),
		name: `Team ${id}`,
		leadId: id % 4 > 0 ? String(id * 13) : null,
		createdAt,
		changedAt: id % 3 === 0 ? createdAt + DAY : createdAt,
		revision: id % 3 === 0 ? 2 : 1
	};
});
const oldMembers = Array.from({ length: MEMBERS }, (_, index) => {
	const id = index + 1;
	const createdAt = START + id * HOUR;
	const archived = id % 6 === 0;
	return {
		id: String(id),
		name: `Member ${id}`,
		teamId: String(1 + ((id * 7) % TEAMS)),
		badge: id % 10 === 0 ? { key: `Member/${id}/badge`, name: 'badge.svg' } : null,
		createdAt,
		revision: 1 + Number(id % 5 === 0) + Number(archived),
		archived,
		...(archived && { archivedAt: createdAt + 2 * DAY })
	};
}).toSorted((a, b) => (a.id < b.id ? -1 : 1));
const LEFT = [
	{ of: 'Member', id: '9001', problems: [{ fields: ['name'], text: 'Enter a name.' }] },
	{ of: 'Member', id: '9002', problems: [{ fields: ['teamId'], text: 'No team has the ID 777.' }] }
];

const openFolder = Effect.gen(function* () {
	const folder = yield* Effect.acquireRelease(
		Effect.promise(() => mkdtemp(join(tmpdir(), 'club-'))),
		(path) => Effect.promise(() => rm(path, { recursive: true, force: true }))
	);
	return layerFolder({ folder }).pipe(Layer.provide(NodeServices.layer));
});

const openClub = Effect.gen(function* () {
	const example = yield* Effect.promise(loadExample);
	const { move, resources, Club, ClubApi, SignedIn, CurrentPerson } = example;
	const postgres = yield* startPostgres;
	const [own, old] = [yield* postgres.emptyDatabase, yield* postgres.emptyDatabase];
	const database = Layer.succeedContext(yield* Layer.build(own.client));
	const oldClub = yield* Layer.build(old.client);
	const files = yield* openFolder;
	const asAda = Layer.merge(
		Layer.succeed(SignedIn, ((effect: Effect.Effect<never>) =>
			Effect.provideService(effect, CurrentPerson, { id: 'ada', name: 'Ada' } as never)) as never),
		RpcMiddleware.layerClient(SignedIn, ({ request, next }) => next(request))
	);
	yield* Effect.provide(fillOldClub(TEAMS, MEMBERS), oldClub);

	const start = Effect.fn(function* (ending?: Ending) {
		const scope = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
		const store = layerPostgres(database, { model: Club });
		const context = yield* Layer.build(
			resources.guards.pipe(
				Layer.provideMerge(Club.layer(resources.layer)),
				Layer.provide(
					oneProcessWith(ending?.seams ?? {}).pipe(Layer.provide(database), Layer.orDie)
				),
				Layer.provideMerge(ending ? Layer.provide(ending.layerStore, store) : store),
				Layer.provideMerge(files),
				Layer.provideMerge(asAda)
			)
		).pipe(Scope.provide(scope), Effect.provideService(References.MinimumLogLevel, 'None'));
		const ada = yield* ClubApi.clientInProcess.pipe(Effect.provide(context), Scope.provide(scope));
		const all = Effect.fn(function* (pages: Pages, by: string, filters: object = {}) {
			const sort = { by, descending: false };
			const found: Listed[] = [];
			let after: string | null = null;
			do {
				const page: Effect.Success<ReturnType<Pages>> = yield* pages({
					search: '',
					sort,
					filters,
					take: 100,
					after
				});
				found.push(...page.entries.map(({ record }) => record));
				after = page.next;
			} while (after !== null);
			return found;
		});
		return {
			ada,
			move: move.pipe(Effect.provide(context), Effect.provide(oldClub)),
			teams: all(ada.TeamPage, 'listPlace', { archived: [true, false] }),
			members: all(ada.MemberPage, 'id', { archived: [true, false] }),
			stop: Scope.close(scope, Exit.void)
		};
	});
	const withoutMembers = <A, E>(run: Effect.Effect<A, E>) =>
		Effect.gen(function* () {
			const sql = yield* SqlClient;
			yield* sql`ALTER TABLE members RENAME TO members_away`;
			const result = yield* run;
			yield* sql`ALTER TABLE members_away RENAME TO members`;
			return result;
		}).pipe(Effect.provide(oldClub));
	return { start, withoutMembers };
});

test(
	'a script that ends between two tables and in the middle of one brings each row once',
	() =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const { start, withoutMembers } = yield* openClub;

					const first = yield* start();
					expect(Exit.isFailure(yield* withoutMembers(Effect.exit(first.move)))).toBe(true);
					const alone = oldTeams.filter(({ leadId }) => leadId === null);
					expect(yield* untilThere(first.teams, alone)).toMatchObject(alone);
					yield* first.stop;

					const ending = endingBefore(MIDDLE);
					const second = yield* start(ending);
					yield* ending.begin;
					yield* Effect.raceFirst(ending.ended, second.move);
					expect(ending.isOff()).toBe(true);
					yield* Effect.forkDetach(second.stop);

					const third = yield* start();
					const { brought, left, differs } = yield* third.move;
					expect(brought).toBeGreaterThan(0);
					expect(brought).toBeLessThan(TEAMS + MEMBERS - TEAMS / 4);
					expect({ left, differs }).toEqual({ left: LEFT, differs: [] });
					expect(yield* untilThere(third.members, oldMembers)).toMatchObject(oldMembers);
					expect(yield* untilThere(third.teams, oldTeams)).toMatchObject(oldTeams);
					const badge = { id: '10', key: 'Member/10/badge' };
					expect(yield* third.ada.MemberFile(badge)).toMatchObject({ name: 'badge.svg' });

					const again = yield* third.move;
					expect(again).toMatchObject({ brought: 0, left: LEFT, differs: [] });
				})
			)
		),
	360_000
);

test('the log of the server has a line for each row that stayed out or differs, and the numbers', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { startMove, resources, Club } = yield* Effect.promise(loadExample);
				const { url } = yield* startPostgres;
				const oldClub = yield* Layer.build(PgClient.layer({ url }));
				yield* Effect.provide(fillOldClub(4, 40), oldClub);
				const club = yield* Layer.build(
					Club.layer(resources.layer).pipe(
						Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
						Layer.provideMerge(yield* openFolder)
					)
				);
				const settings = { OLD_DATABASE_URL: Redacted.value(url) };
				const linesOfAStart = Effect.gen(function* () {
					const lines: string[] = [];
					yield* startMove.pipe(
						Effect.provide(club),
						Effect.provideService(ServerHost, { run: Effect.asVoid } as never),
						Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
						Effect.provide(Logger.layer([writingTo(lines)]))
					);
					return lines.filter((line) => /^(Member|Team|The move) /.test(line));
				});
				const left = [
					'Member 9001 stayed out. name: Enter a name.',
					'Member 9002 stayed out. teamId: No team has the ID 777.'
				];
				expect(yield* linesOfAStart).toEqual([
					...left,
					'The move has ended: 44 brought, 2 stayed out, 0 with other values'
				]);
				const sql = yield* Effect.provide(SqlClient, oldClub);
				yield* sql`UPDATE members SET name = 'Renamed' WHERE id = 7`;
				expect(yield* linesOfAStart).toEqual([
					...left,
					'Member 7 has other values in the old database: name',
					'The move has ended: 0 brought, 2 stayed out, 1 with other values'
				]);
			})
		)
	));
