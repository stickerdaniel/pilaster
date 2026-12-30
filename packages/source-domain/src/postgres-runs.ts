import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { SqlClient } from 'effect/sql/SqlClient';
import type { Fragment } from 'effect/sql/Statement';
import { PRODUCT_NAME, type RunEnd } from '#repo/core/internal';
import { DELETIONS_NAME, lacksColumn, TABLES_NAME } from './postgres-deletions.ts';
import {
	ALIVE,
	LEASE,
	MOST_LINKED,
	MOST_OWN,
	Result,
	type LeftOutLine,
	type OpenLine,
	type OwnRow,
	type Repeated,
	type RunRows,
	type SpentFile,
	type StrayLine
} from './run-rows.ts';

const endIn = (ended: string | null) => (ended === null ? null : (JSON.parse(ended) as RunEnd));

const LOCK = `${PRODUCT_NAME}_runs`;
const LINES = `${PRODUCT_NAME}_run_lines`;
const decodeResult = Schema.decodeSync(Schema.fromJsonString(Result));
interface OwnEnd {
	readonly ended: string | null;
	readonly made: boolean;
	readonly file: string | null;
}

export const openRuns = Effect.fnUntraced(function* (sql: SqlClient) {
	const [runs, lines, turns, steps] = ['runs', 'run_lines', 'run_turns', 'run_steps'].map((name) =>
		sql(`${PRODUCT_NAME}_${name}`)
	) as [
		ReturnType<typeof sql>,
		ReturnType<typeof sql>,
		ReturnType<typeof sql>,
		ReturnType<typeof sql>
	];
	const locked = sql`SELECT pg_advisory_xact_lock(hashtextextended(${LOCK}, 0))`;
	const now = sql`clock_timestamp()`;
	const nextTurn = sql`nextval(${`${PRODUCT_NAME}_run_turns`}::regclass)`;
	const seconds = (count: number) => sql`make_interval(secs => ${count}::float8)`;
	const waitAfter = (waits: readonly number[], attempts: ReturnType<typeof sql.literal>) =>
		sql`${now} + make_interval(secs => COALESCE((${waits.map(String)}::text[]::float8[])[${attempts}], 0))`;
	const [begun, tries, nextTry] = ['begun', 'tries', 'tries + 1'].map((text) =>
		sql.literal(text)
	) as [
		ReturnType<typeof sql.literal>,
		ReturnType<typeof sql.literal>,
		ReturnType<typeof sql.literal>
	];
	const isAsking = sql`(busy > ${now} OR asked > ${now} - ${seconds(ALIVE)})`;
	const othersThan = (run: Fragment) =>
		sql`SELECT count(*)::int AS beside,
			(count(*) FILTER (WHERE mine.id IS NULL OR other.busy > ${now}
				OR (other.turn < mine.turn AND NOT other.stale AND other.due <= ${now})))::int AS before
			FROM ${runs} AS other WHERE mine.ended IS NULL AND other.ended IS NULL AND other.id <> ${run}
			AND other.lane = COALESCE(mine.lane, 'actions')
			AND (other.busy > ${now} OR other.asked > ${now} - ${seconds(ALIVE)})`;
	const totalSeen = sql`CASE WHEN mine.lane = 'works' AND others.before > 0 AND (mine.busy > ${now}) IS NOT TRUE
		THEN NULL ELSE COALESCE(mine.total, mine.goal) END`;
	const isOpen = (run: string, ids: readonly string[]) =>
		sql`run = ${run} AND id = ANY (${[...ids]}::text[]) AND outcome IS NULL`;

	yield* sql.withTransaction(
		Effect.gen(function* () {
			yield* locked;
			yield* sql`CREATE SEQUENCE IF NOT EXISTS ${turns}`;
			yield* sql`CREATE TABLE IF NOT EXISTS ${runs} (
				id text PRIMARY KEY,
				person text NOT NULL,
				resource text NOT NULL,
				action text NOT NULL,
				turn bigint NOT NULL,
				began timestamptz NOT NULL DEFAULT ${now},
				asked timestamptz NOT NULL DEFAULT ${now},
				due timestamptz NOT NULL DEFAULT ${now},
				busy timestamptz,
				begun int NOT NULL DEFAULT 0,
				chosen int,
				total int,
				done int,
				unsent int,
				left_out int,
				ended json,
				reads text[] NOT NULL DEFAULT '{}',
				stale boolean NOT NULL DEFAULT false,
				lane text NOT NULL DEFAULT 'actions',
				taken int NOT NULL DEFAULT 0,
				progress int,
				goal int,
				result text,
				file text,
				spent text[] NOT NULL DEFAULT '{}',
				erased boolean NOT NULL DEFAULT false,
				forgotten boolean NOT NULL DEFAULT false
			)`;
			yield* sql`CREATE TABLE IF NOT EXISTS ${steps} (
				run text,
				step text,
				answer text NOT NULL,
				PRIMARY KEY (run, step)
			)`;
			yield* sql`CREATE TABLE IF NOT EXISTS ${lines} (
				run text,
				at int,
				id text,
				mark uuid NOT NULL DEFAULT gen_random_uuid(),
				input text,
				outcome text,
				reason text,
				tries int NOT NULL DEFAULT 0,
				cut boolean NOT NULL DEFAULT false,
				due timestamptz NOT NULL DEFAULT ${now},
				line int,
				revision int,
				key text,
				met text[] NOT NULL DEFAULT '{}',
				cells text,
				PRIMARY KEY (run, at)
			)`;
			yield* sql`DELETE FROM ${steps} AS kept
				WHERE NOT EXISTS (SELECT 1 FROM ${runs} WHERE id = kept.run)`;
			if (yield* lacksColumn(sql, LOCK, 'forgotten'))
				yield* sql`ALTER TABLE ${runs} ADD COLUMN lane text NOT NULL DEFAULT 'actions',
					ADD COLUMN taken int NOT NULL DEFAULT 0, ADD COLUMN progress int, ADD COLUMN goal int,
					ADD COLUMN result text, ADD COLUMN file text,
					ADD COLUMN spent text[] NOT NULL DEFAULT '{}',
					ADD COLUMN erased boolean NOT NULL DEFAULT false,
					ADD COLUMN forgotten boolean NOT NULL DEFAULT false`;
			if (yield* lacksColumn(sql, LINES, 'cells')) {
				yield* sql`ALTER TABLE ${runs} ADD COLUMN left_out int`;
				yield* sql`ALTER TABLE ${lines} ADD COLUMN line int, ADD COLUMN revision int,
					ADD COLUMN key text, ADD COLUMN met text[] NOT NULL DEFAULT '{}', ADD COLUMN cells text`;
			}
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${PRODUCT_NAME}_runs_person`)} ON ${runs} (person)`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${PRODUCT_NAME}_run_lines_open`)}
				ON ${lines} (run, cut, at) WHERE outcome IS NULL`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${PRODUCT_NAME}_run_lines_id`)} ON ${lines} (run, id)`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${PRODUCT_NAME}_run_lines_met`)}
				ON ${lines} USING gin (met) WHERE met <> '{}'`;
		})
	);

	const emptied = sql`id = NULL, input = NULL, key = NULL, met = '{}', cells = NULL, reason = NULL, outcome = COALESCE(outcome,
		CASE WHEN cut AND reader.action = 'Delete' THEN 'done' ELSE 'gone' END)`;
	const first = <Row, A>(
		rows: Effect.Effect<readonly Row[], unknown>,
		otherwise: A,
		of: (row: Row) => A
	) => Effect.orDie(Effect.map(rows, ([row]) => (row === undefined ? otherwise : of(row))));
	const done = (statement: Effect.Effect<unknown, unknown>) =>
		Effect.orDie(Effect.asVoid(statement));

	const allSpent = sql`spent = spent || array_remove(ARRAY[file], NULL), file = NULL`;
	const holding = (run: string) => sql`SELECT 1 FROM ${runs} WHERE id = ${run} FOR UPDATE`;
	const atWork = (run: string, taken: number) =>
		sql`id = ${run} AND taken = ${taken} AND NOT stale AND ended IS NULL`;
	const isMade = (statement: Effect.Effect<readonly unknown[], unknown>) =>
		Effect.orDie(Effect.map(statement, (made) => made.length > 0));
	const holdingReaders = (resource: string) =>
		sql`SELECT 1 FROM ${runs} WHERE ${resource} = ANY (reads) ORDER BY id FOR UPDATE`;
	const emptyDeleted = (run: string) =>
		sql`UPDATE ${lines} AS kept SET ${emptied}
			FROM ${runs} AS reader, ${sql(TABLES_NAME)} AS opened, ${sql(DELETIONS_NAME)} AS deleted
			WHERE kept.run = ${run} AND reader.id = kept.run AND opened.resource = ANY (reader.reads)
			AND deleted.aggregate = opened.aggregate AND kept.id = deleted.id`;
	const emptyNamed = (ids: Fragment, isRead: Fragment) =>
		Effect.forEach(
			[sql`kept.id = ANY (${ids})`, sql`kept.met <> '{}' AND kept.met && ${ids}`],
			(isNamed) =>
				sql`UPDATE ${lines} AS kept SET ${emptied} FROM ${runs} AS reader
					WHERE kept.run = reader.id AND ${isRead} AND ${isNamed}`
		);
	const emptyDeletedAmong = (run: string, ids: readonly string[]) =>
		sql<{ id: string }>`SELECT deleted.id
			FROM ${runs} AS reader, ${sql(TABLES_NAME)} AS opened, ${sql(DELETIONS_NAME)} AS deleted
			WHERE reader.id = ${run} AND opened.resource = ANY (reader.reads)
			AND deleted.aggregate = opened.aggregate AND deleted.id = ANY (${[...new Set(ids)]}::text[])`.pipe(
			Effect.flatMap((gone) =>
				gone.length === 0
					? Effect.void
					: emptyNamed(sql`${gone.map(({ id }) => id)}::text[]`, sql`reader.id = ${run}`)
			)
		);

	const rows: RunRows = {
		enter: (run, { person, resource, action, chosen, lane = 'actions' }) =>
			done(sql`INSERT INTO ${runs} (id, person, resource, action, chosen, lane, turn)
				VALUES (${run}, ${person}, ${resource}, ${action}, ${chosen}, ${lane}, ${nextTurn})
				ON CONFLICT DO NOTHING`),
		turn: (run) =>
			sql
				.withTransaction(
					Effect.gen(function* () {
						yield* locked;
						const [mine] = yield* sql<{
							turn: string;
							wait: number;
							stale: boolean;
							lane: string;
							taken: number;
						}>`UPDATE ${runs} SET asked = ${now} WHERE id = ${run}
							RETURNING turn::text, stale, lane, taken, extract(epoch FROM due - ${now})::float8 AS wait`;
						if (!mine) return { ahead: 0, wait: 0, taken: 0 };
						const { taken } = mine;
						if (mine.stale || mine.wait > 0)
							return { ahead: 0, wait: Math.max(mine.wait, 0.25), taken };
						const [before] = yield* sql<{ ahead: number }>`
							SELECT count(*)::int AS ahead FROM ${runs}
							WHERE ended IS NULL AND id <> ${run} AND lane = ${mine.lane} AND ${isAsking} AND (busy > ${now}
								OR (turn < ${mine.turn}::bigint AND NOT stale AND due <= ${now}))`;
						const ahead = before?.ahead ?? 0;
						if (ahead > 0) return { ahead, wait: 0, taken };
						yield* sql`UPDATE ${runs} SET busy = ${now} + ${seconds(LEASE)}, taken = taken + 1
							WHERE id = ${run}`;
						return { ahead, wait: 0, taken: taken + 1 };
					})
				)
				.pipe(Effect.orDie),
		hold: (run, taken, waits, progress) =>
			first(
				sql<{
					stale: boolean;
				}>`UPDATE ${runs} SET asked = ${now}, busy = ${now} + ${seconds(LEASE)},
					progress = COALESCE(${progress && progress.done}::int, progress),
					goal = COALESCE(${progress && progress.of}::int, goal),
					due = ${waitAfter(waits, begun)} WHERE id = ${run} AND taken = ${taken} RETURNING stale`,
				{ stale: true },
				({ stale }) => ({ stale })
			),
		leave: (run, taken) =>
			done(
				sql`UPDATE ${runs} SET busy = NULL, turn = ${nextTurn} WHERE id = ${run} AND taken = ${taken}`
			),
		rest: (run, wait) =>
			done(sql`UPDATE ${runs} SET due = ${now} + ${seconds(wait)} WHERE id = ${run}`),
		age: (run) =>
			first(
				sql<{ age: number }>`SELECT extract(epoch FROM ${now} - began)::float8 AS age
					FROM ${runs} WHERE id = ${run}`,
				0,
				({ age }) => age
			),
		begin: (run, waits) =>
			sql
				.withTransaction(
					Effect.andThen(
						sql`UPDATE ${runs} SET begun = begun + 1,
							goal = CASE WHEN lane = 'works' THEN COALESCE(goal, 0) END WHERE id = ${run}`,
						first(
							sql<{ begun: number }>`UPDATE ${runs} SET due = ${waitAfter(waits, begun)}
								WHERE id = ${run} RETURNING begun`,
							0,
							({ begun }) => begun
						)
					)
				)
				.pipe(Effect.orDie),
		again: (run, waits) =>
			done(sql`UPDATE ${runs} SET due = ${waitAfter(waits, begun)} WHERE id = ${run}`),
		giveBack: (run) =>
			done(sql`UPDATE ${runs} SET begun = greatest(begun - 1, 0), due = ${now} WHERE id = ${run}`),
		plan: (run, planned) =>
			sql
				.withTransaction(
					Effect.gen(function* () {
						const made =
							yield* sql`UPDATE ${runs} SET total = ${planned.length}, begun = 0, due = ${now}
							WHERE id = ${run} AND total IS NULL AND ended IS NULL AND NOT stale RETURNING id`;
						if (made.length === 0) return false;
						yield* sql`INSERT INTO ${lines} (run, at, id, input, outcome, reason)
							SELECT ${run}, at, id, input, outcome, reason FROM unnest(
								${planned.map(({ id }) => id)}::text[],
								${planned.map(({ input }) => input)}::text[],
								${planned.map(({ settled }) => settled?.outcome ?? null)}::text[],
								${planned.map(({ settled }) => settled?.reason ?? null)}::text[]
							) WITH ORDINALITY AS given (id, input, outcome, reason, at)`;
						yield* emptyDeleted(run);
						return true;
					})
				)
				.pipe(Effect.orDie),
		take: (run, taken) =>
			sql
				.withTransaction(
					Effect.gen(function* () {
						const [open] = yield* sql`SELECT 1 FROM ${runs}
							WHERE id = ${run} AND ended IS NULL FOR UPDATE`;
						if (!open || taken.length === 0) return;
						yield* sql`INSERT INTO ${lines} (run, at, line, id, revision, key, met, input, cells, outcome, reason)
							SELECT ${run}, at, line, id, revision, key,
								ARRAY(SELECT jsonb_array_elements_text(met::jsonb)), input, cells, outcome, reason
							FROM unnest(
								${taken.map(({ at }) => at)}::int[],
								${taken.map(({ line }) => line)}::int[],
								${taken.map(({ id }) => id)}::text[],
								${taken.map(({ revision }) => revision)}::int[],
								${taken.map(({ key }) => key)}::text[],
								${taken.map(({ met }) => JSON.stringify(met))}::text[],
								${taken.map(({ input }) => input)}::text[],
								${taken.map(({ cells }) => cells)}::text[],
								${taken.map(({ settled }) => settled?.outcome ?? null)}::text[],
								${taken.map(({ settled }) => settled?.reason ?? null)}::text[]
							) AS given (at, line, id, revision, key, met, input, cells, outcome, reason)
							ON CONFLICT DO NOTHING`;
						yield* emptyDeletedAmong(
							run,
							taken.flatMap(({ id, met }) => [id, ...met])
						);
					})
				)
				.pipe(Effect.orDie),
		seal: (run, reasonOf) =>
			sql
				.withTransaction(
					Effect.gen(function* () {
						const [waiting] = yield* sql<{ open: number }>`
							SELECT (SELECT count(*)::int FROM ${lines} WHERE run = ${run} AND outcome IS NULL) AS open
							FROM ${runs} WHERE id = ${run} AND total IS NULL AND ended IS NULL FOR UPDATE`;
						if (!waiting) return;
						const repeated = yield* sql<Repeated & { at: number }>`SELECT at, id,
								CASE WHEN key IS NOT NULL AND with_key < at THEN key END AS key,
								CASE WHEN key IS NOT NULL AND with_key < at THEN line_of_key ELSE line_of_id END AS line
							FROM (SELECT at, id, key, min(at) OVER keyed AS with_key, min(at) OVER named AS with_id,
									first_value(line) OVER (keyed ORDER BY at) AS line_of_key,
									first_value(line) OVER (named ORDER BY at) AS line_of_id
								FROM ${lines} WHERE run = ${run} AND outcome IS NULL
								WINDOW keyed AS (PARTITION BY key), named AS (PARTITION BY id)) AS open
							WHERE (key IS NOT NULL AND with_key < at) OR with_id < at`;
						yield* sql`UPDATE ${lines} AS kept
							SET met = ARRAY(SELECT unnest(kept.met || linked.ids) EXCEPT SELECT kept.id)
							FROM (SELECT key, CASE WHEN count(*) > ${MOST_LINKED}::int
									THEN (array_agg(id ORDER BY at) FILTER (WHERE outcome IS NULL))[1:1]
									ELSE array_agg(id) || ARRAY(SELECT unnest(met) FROM ${lines} AS one
										WHERE one.run = ${run} AND one.id = ANY (array_agg(each.id)) AND one.key = each.key) END AS ids
								FROM ${lines} AS each WHERE run = ${run} AND key IS NOT NULL
								GROUP BY key HAVING count(*) > 1) AS linked
							WHERE kept.run = ${run} AND kept.key = linked.key AND NOT linked.ids <@ (kept.met || kept.id)`;
						yield* sql`UPDATE ${lines} AS kept
							SET outcome = 'refused', reason = given.reason, input = NULL
							FROM unnest(
								${repeated.map(({ at }) => at)}::int[],
								${repeated.map(reasonOf)}::text[]
							) AS given (at, reason) WHERE kept.run = ${run} AND kept.at = given.at`;
						yield* sql`UPDATE ${lines} SET key = NULL
							WHERE run = ${run} AND outcome IS NOT NULL AND key IS NOT NULL`;
						yield* sql`UPDATE ${runs} SET total = ${waiting.open}, due = ${now} WHERE id = ${run}`;
					})
				)
				.pipe(Effect.orDie),
		made: (run) =>
			sql<{ id: string }>`SELECT id FROM ${lines}
				WHERE run = ${run} AND outcome = 'done' AND revision IS NULL AND id IS NOT NULL ORDER BY at`.pipe(
				Effect.map((found) => found.map(({ id }) => id)),
				Effect.orDie
			),
		stray: (run, after, take) =>
			Effect.orDie(
				sql<StrayLine>`SELECT at, line, cells, outcome, reason FROM ${lines}
					WHERE run = ${run} AND at > ${after} AND cells IS NOT NULL ORDER BY at LIMIT ${take}`
			),
		open: (run, most) =>
			Effect.orDie(
				sql<OpenLine>`
					SELECT id, revision, mark, input, tries, cut FROM ${lines}
					WHERE run = ${run} AND outcome IS NULL AND due <= ${now} ORDER BY cut, at LIMIT ${most}`
			),
		left: (run) =>
			first(
				sql<{ count: number; wait: number }>`SELECT count(*)::int AS count,
					greatest(COALESCE(extract(epoch FROM min(due) - ${now}), 0), 0)::float8 AS wait
					FROM ${lines} WHERE run = ${run} AND outcome IS NULL`,
				{ count: 0, wait: 0 },
				({ count, wait }) => ({ count, wait })
			),
		settle: (run, settled) => {
			const meeting = settled.flatMap(({ id, met = [] }) => met.map((met) => ({ id, met })));
			const meet = sql`UPDATE ${lines} AS kept SET met = kept.met || given.met
				FROM (SELECT id, array_agg(met) AS met FROM unnest(
					${meeting.map(({ id }) => id)}::text[],
					${meeting.map(({ met }) => met)}::text[]
				) AS each (id, met) GROUP BY id) AS given
				WHERE kept.run = ${run} AND kept.met <> '{}' AND kept.met @> ARRAY[given.id]`;
			const settling = Effect.andThen(
				sql`UPDATE ${lines} AS kept
						SET outcome = given.outcome, reason = given.reason, input = NULL, key = NULL,
							met = CASE WHEN given.outcome = 'done' THEN '{}'
								ELSE kept.met || ARRAY(SELECT jsonb_array_elements_text(given.met::jsonb)) END,
							cells = CASE WHEN given.outcome = 'done' THEN NULL ELSE kept.cells END
						FROM unnest(
							${settled.map(({ id }) => id)}::text[],
							${settled.map(({ outcome }) => outcome)}::text[],
							${settled.map(({ reason }) => reason)}::text[],
							${settled.map(({ met = [] }) => JSON.stringify(met))}::text[]
						) AS given (id, outcome, reason, met)
						WHERE kept.run = ${run} AND kept.id = given.id AND kept.outcome IS NULL`,
				sql`UPDATE ${lines} SET outcome = 'done'
						WHERE run = ${run} AND id IS NULL AND outcome = 'gone' AND mark::text = ANY (
							${settled.flatMap(({ mark, outcome }) => (outcome === 'done' ? [mark] : []))}::text[]
						)`
			);
			return meeting.length === 0
				? done(settling)
				: sql
						.withTransaction(
							holding(run).pipe(
								Effect.andThen(settling),
								Effect.andThen(meet),
								Effect.andThen(
									emptyDeletedAmong(
										run,
										meeting.map(({ met }) => met)
									)
								)
							)
						)
						.pipe(done);
		},
		sending: (run, id, waits) =>
			done(sql`UPDATE ${lines} SET tries = tries + 1, cut = true, due = ${waitAfter(waits, nextTry)}
				WHERE ${isOpen(run, [id])}`),
		later: (run, ids, waits) =>
			done(sql`UPDATE ${lines} SET cut = false, due = ${waitAfter(waits, tries)}
				WHERE ${isOpen(run, ids)}`),
		unsent: (run, ids) =>
			done(sql`UPDATE ${lines} SET cut = false, tries = greatest(tries - 1, 0), due = ${now}
				WHERE ${isOpen(run, ids)}`),
		reads: (run, resource) =>
			done(sql`UPDATE ${runs} SET reads = array_append(reads, ${resource})
				WHERE id = ${run} AND NOT ${resource} = ANY (reads)`),
		readBy: (run) =>
			first(
				sql<{ reads: readonly string[] }>`SELECT reads FROM ${runs} WHERE id = ${run}`,
				[],
				({ reads }) => reads
			),
		answer: (run, step) =>
			first(
				sql<{ answer: string }>`SELECT kept.answer FROM ${steps} AS kept
					JOIN ${runs} AS mine ON mine.id = kept.run AND NOT mine.stale
					WHERE kept.run = ${run} AND kept.step = ${step}`,
				null,
				({ answer }) => answer
			),
		remember: (run, taken, step, answer) =>
			isMade(sql`WITH mine AS (SELECT id FROM ${runs} WHERE ${atWork(run, taken)} FOR UPDATE)
				INSERT INTO ${steps} (run, step, answer) SELECT id, ${step}, ${answer} FROM mine
				ON CONFLICT (run, step) DO UPDATE SET answer = excluded.answer RETURNING run`),
		writes: (run, taken, file) =>
			isMade(sql`UPDATE ${runs} SET spent = spent || array_remove(ARRAY[file], NULL), file = ${file}
				WHERE ${atWork(run, taken)} RETURNING id`),
		spend: (run, file) =>
			done(sql`UPDATE ${runs} SET spent = array_append(array_remove(spent, ${file}), ${file}),
				file = NULLIF(file, ${file})
				WHERE id = ${run} AND (ended IS NULL OR file IS DISTINCT FROM ${file})`),
		finish: (run, taken, result) =>
			isMade(sql`UPDATE ${runs} SET result = ${JSON.stringify(result)}, erased = false, busy = NULL,
				done = 0, unsent = 0, left_out = 0, ended = ${JSON.stringify({ how: 'done', reason: null })}::json
				WHERE ${atWork(run, taken)} RETURNING id`),
		result: (run) =>
			first(
				sql<
					Pick<OwnRow, 'erased' | 'reads'> & { readonly result: string | null }
				>`SELECT result, erased, reads FROM ${runs} WHERE id = ${run}`,
				{ result: null, erased: false, reads: [] },
				({ result, ...kept }) => ({
					...kept,
					result: result === null ? null : decodeResult(result)
				})
			),
		spentFiles: (run) =>
			first(
				sql<{ spent: readonly string[] }>`SELECT spent FROM ${runs} WHERE id = ${run}`,
				[],
				({ spent }) => spent
			),
		erasedFiles: (resource) =>
			Effect.orDie(
				sql<SpentFile>`SELECT forgotten, unnest(spent) AS file FROM ${runs}
					WHERE ${resource} = ANY (reads) AND spent <> '{}' ORDER BY id`
			),
		fileGone: (run, file) =>
			sql
				.withTransaction(
					Effect.andThen(
						sql`UPDATE ${runs} SET spent = array_remove(spent, ${file}) WHERE id = ${run}`,
						sql`DELETE FROM ${runs} WHERE id = ${run} AND forgotten AND spent = '{}'`
					)
				)
				.pipe(done),
		end: (run, end) =>
			sql
				.withTransaction(
					Effect.andThen(
						Effect.andThen(
							Effect.andThen(
								holding(run),
								sql`DELETE FROM ${lines} WHERE run IN
									(SELECT id FROM ${runs} WHERE id = ${run} AND total IS NULL)`
							),
							sql`UPDATE ${lines} SET input = NULL, key = NULL
								WHERE run = ${run} AND (input IS NOT NULL OR key IS NOT NULL)`
						),
						sql`UPDATE ${runs} AS mine SET ended = COALESCE(mine.ended, ${JSON.stringify(end)}::json),
							done = COALESCE(mine.done, tally.done), unsent = COALESCE(mine.unsent, tally.unsent),
							left_out = COALESCE(mine.left_out, tally.settled - tally.done),
							spent = CASE WHEN mine.ended IS NULL THEN mine.spent || array_remove(ARRAY[mine.file], NULL)
								ELSE mine.spent END,
							file = CASE WHEN mine.ended IS NULL THEN NULL ELSE mine.file END,
							busy = NULL, stale = false
							FROM (SELECT (count(*) FILTER (WHERE outcome = 'done'))::int AS done,
								(count(*) - count(outcome))::int AS unsent, count(outcome)::int AS settled
								FROM ${lines} WHERE run = ${run}) AS tally
							WHERE mine.id = ${run}`
					)
				)
				.pipe(done),
		ended: (run) =>
			first(
				sql<{ ended: string | null }>`SELECT ended::text AS ended FROM ${runs} WHERE id = ${run}`,
				null,
				({ ended }) => endIn(ended)
			),
		stands: (run) =>
			first(
				sql<{
					total: number | null;
					settled: number;
					done: number;
					before: number;
					beside: number;
				}>`
					SELECT ${totalSeen} AS total,
						COALESCE(mine.total - counted.open, mine.progress, 0) AS settled, counted.done, others.before, others.beside
					FROM (SELECT 1) AS one LEFT JOIN ${runs} AS mine ON mine.id = ${run}
					CROSS JOIN LATERAL (SELECT (count(*) - count(outcome))::int AS open,
						(count(*) FILTER (WHERE outcome = 'done'))::int AS done
						FROM ${lines} WHERE run = ${run}) AS counted
					CROSS JOIN LATERAL (${othersThan(sql`${run}`)}) AS others`,
				{ total: null, settled: 0, done: 0, before: 0, beside: 0 },
				(standing) => standing
			),
		own: (person) =>
			sql<Omit<OwnRow, 'end' | 'made'> & OwnEnd>`
				SELECT mine.id, mine.resource, mine.action, mine.ended::text AS ended,
					${totalSeen} AS total,
					(extract(epoch FROM mine.began) * 1000)::float8 AS began,
					COALESCE(mine.total, mine.chosen) AS count,
					COALESCE(mine.done, counted.done) AS done,
					COALESCE(mine.unsent, counted.unsent) AS left,
					COALESCE(mine.left_out, counted.settled - counted.done) AS "leftOut",
					COALESCE(mine.total - counted.unsent, mine.progress, 0) AS settled, others.before, others.beside,
					mine.erased, mine.reads, mine.result IS NOT NULL AS made, CASE WHEN mine.file IS NOT NULL THEN mine.result END AS file
				FROM (SELECT * FROM ${runs} WHERE person = ${person} AND NOT forgotten
					ORDER BY ended IS NOT NULL, began DESC, turn DESC LIMIT ${MOST_OWN}) AS mine
				CROSS JOIN LATERAL (SELECT count(outcome)::int AS settled,
					(count(*) FILTER (WHERE outcome = 'done'))::int AS done,
					(count(*) - count(outcome))::int AS unsent FROM ${lines}
					WHERE mine.ended IS NULL AND run = mine.id) AS counted
				CROSS JOIN LATERAL (${othersThan(sql`mine.id`)}) AS others
				ORDER BY mine.ended IS NOT NULL, mine.began DESC, mine.turn DESC`.pipe(
				Effect.map((found) =>
					found.map(({ ended, made, file, ...row }) => ({
						...row,
						end: endIn(ended),
						made: file === null ? (made ? ('text' as const) : null) : decodeResult(file)
					}))
				),
				Effect.orDie
			),
		leftOut: (run) =>
			sql<{ id: string | null; outcome: 'refused' | null; reason: string | null }>`
				SELECT id, outcome, reason FROM ${lines}
				WHERE run = ${run} AND outcome IS DISTINCT FROM 'done' ORDER BY at`.pipe(
				Effect.map((found) =>
					found.map(({ id, outcome, reason }): LeftOutLine => ({
						id,
						settled: outcome && { outcome, reason }
					}))
				),
				Effect.orDie
			),
		erase: (resource, id) =>
			sql
				.withTransaction(
					Effect.andThen(
						Effect.andThen(
							holdingReaders(resource),
							Effect.andThen(
								sql`UPDATE ${runs} SET stale = ended IS NULL AND total IS NULL, erased = true, result = NULL,
									${allSpent}
									WHERE ${resource} = ANY (reads)`,
								sql`DELETE FROM ${steps} USING ${runs} AS reader
									WHERE run = reader.id AND ${resource} = ANY (reader.reads)`
							)
						),
						emptyNamed(sql`ARRAY[${id}]::text[]`, sql`${resource} = ANY (reader.reads)`)
					)
				)
				.pipe(done),
		erasing: (resource) =>
			first(
				sql<{ busy: number }>`SELECT count(*)::int AS busy FROM ${runs}
					WHERE ${resource} = ANY (reads) AND stale AND busy > ${now}`,
				0,
				({ busy }) => busy
			),
		erased: (resource) =>
			sql
				.withTransaction(
					Effect.andThen(
						holdingReaders(resource),
						sql`UPDATE ${runs} SET due = ${now}, stale = false, taken = taken + 1
							WHERE ${resource} = ANY (reads) AND stale AND (busy IS NULL OR busy <= ${now})`
					)
				)
				.pipe(done),
		forget: (run) =>
			sql
				.withTransaction(
					Effect.all([
						sql`DELETE FROM ${runs} WHERE id = ${run} AND file IS NULL AND spent = '{}'`,
						sql`UPDATE ${runs} SET person = '', result = NULL, forgotten = true, ${allSpent} WHERE id = ${run}`,
						sql`DELETE FROM ${lines} WHERE run = ${run}`,
						sql`DELETE FROM ${steps} WHERE run = ${run}`
					])
				)
				.pipe(done)
	};
	return rows;
});
