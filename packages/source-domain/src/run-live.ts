import type { Progress } from '@alchemy.run/domain/Projection';
import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Activity, DurableClock } from 'effect/workflow';
import type { WorkflowEngine, WorkflowInstance } from 'effect/workflow/WorkflowEngine';
import {
	givenFrom,
	readIssues,
	refusalText,
	RunEnd,
	type AnyAction,
	type Availability,
	type RunAnswer,
	type Right,
	type RunLeftOut
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { codecOfAsked, codecOfChosen, jsonOf } from './begin-run.ts';
import { existingIn, mayImport } from './import-deciding.ts';
import { implement } from './handling.ts';
import { importerOf, type Importer, type Sender } from './import-live.ts';
import { receivingOf } from './import-receiving.ts';
import { saidIn } from './import-texts.ts';
import { PilasterImportPart, PilasterImports, type Importing } from './import.ts';
import { checkServed } from './served.ts';
import {
	lacksFilter,
	lacksLens,
	lensNamedIn,
	ownLensIn,
	ownRowsOf,
	rightsOfOwn,
	type OwnRows
} from './own-rows.ts';
import { personNow } from './person-now.ts';
import {
	openPlacesForGuards,
	readerOf,
	RightMissing,
	type Filtered,
	type Leaving,
	type Person,
	type Reader
} from './reader.ts';
import { FieldUnseen, LensMissing, RecordMissing } from './refusals.ts';
import {
	standsOf,
	type LeftOutLine,
	type OpenLine,
	type Outcome,
	type PlannedLine,
	type Progress as Moved,
	type Settled,
	type SettledLine
} from './run-rows.ts';
import { firstToClaim, stillLate, type Claim, type Holding } from './run-claims.ts';
import { closedIn, workIn } from './run-closed.ts';
import {
	IMPORT,
	knownRun,
	PilasterRunForgotten,
	PilasterRunMissing,
	PilasterRunWork,
	type PilasterRunStarted,
	type KnownRun,
	type ManyAction,
	type Runs,
	type Working
} from './run.ts';
import type { Searched } from './search.ts';
import { tellingEnds } from './run-notices-live.ts';
import { rightsIn, STILL_FILLS, WhileFilling, withStanding } from './standing.ts';
import { openRunRows } from './store.ts';
import { openedFor, worksOf, type WorkDoing } from './work-live.ts';

const codecOfGiven = (action: AnyAction) =>
	Schema.fromJsonString(
		jsonOf(
			Schema.Struct(
				Struct.pick(
					action.command.fields as Schema.Struct.Fields,
					Object.keys(action.given)
				) as Schema.Struct.Fields
			)
		) as Schema.Codec<unknown, unknown>
	);

export const RunPace = Context.Reference('source-domain/RunPace', {
	defaultValue: () => ({
		inATurn: 40,
		atOnce: 4,
		waits: [1, 5, 30],
		turn: 2000,
		command: 5000,
		listed: 3000,
		claimed: 60_000,
		directory: 5000,
		reading: 60_000,
		part: 300_000,
		longest: 7 * 86_400_000,
		kept: 7 * 86_400_000,
		read: 1000,
		silent: 600_000,
		attempt: 3_600_000,
		away: 30,
		again: 3_600_000
	})
});

const NAMED = 50;
const TRIED_AGAIN = 1000;
const GROUPS = 50;
const LONGEST_AGAIN = 24;
const ORDER = ['refused', 'notNow', 'failed', 'left', 'gone'] as const;

interface Offered extends ManyAction {
	readonly reader: Reader;
	readonly sending: Sender;
	readonly list: Progress;
	readonly own: ReadonlyMap<string, OwnRows>;
}

interface Made {
	readonly action: AnyAction;
	readonly command: object;
	readonly sending: Sender;
}
type Ended = Settled & Pick<SettledLine, 'met'>;

interface Doing extends Pick<Offered, 'listed' | 'list'> {
	readonly rightsFor: (run: KnownRun) => readonly Right[];
	readonly rightsOfList: (run: KnownRun) => readonly Right[];
	readonly begin: (
		key: string,
		run: KnownRun,
		person: Person,
		lines: readonly OpenLine[]
	) => Effect.Effect<((line: OpenLine) => Effect.Effect<Result.Result<Made, Ended>>) | RunEnd>;
	readonly settledBy: (
		line: OpenLine,
		failure: { readonly _tag: string },
		person: Person
	) => Effect.Effect<Settled>;
	readonly claimOf?: ((made: Made) => Claim) | undefined;
	readonly reads: { readonly many: Offered } | { readonly file: Importer };
}

interface Allowed<Work = Doing> {
	readonly run: KnownRun;
	readonly offered: Work;
	readonly person: Person;
}

const patient = Schedule.min([Schedule.exponential('100 millis'), Schedule.spaced('2 seconds')]);

const untilItWorks =
	(name: string) =>
	<A>(effect: Effect.Effect<A>) =>
		effect.pipe(
			Effect.sandbox,
			Effect.tapError((cause) => Effect.logWarning(`${name} runs again`, cause)),
			Effect.retry(patient),
			Effect.orDie
		);

const surely = untilItWorks('A statement of a run');

const step = <A, I>(name: string, success: Schema.Codec<A, I>, execute: Effect.Effect<A>) =>
	Activity.make({
		name,
		success,
		execute: untilItWorks(`The step ${name}`)(execute)
	});

type Reason = NonNullable<RunEnd['reason']>;
type Plain = Exclude<Reason['_tag'], 'FieldUnseen' | 'FileMissing' | 'StorageRefused'>;

const ends = (how: RunEnd['how'], reason: Plain | null = null): RunEnd => ({
	how,
	reason: reason && { _tag: reason }
});
const closed = (field: string): RunEnd => ({
	how: 'refused',
	reason: { _tag: 'FieldUnseen', field }
});
const isEnd = (said: object | null): said is RunEnd => said !== null && 'how' in said;
interface Away {
	readonly away: true;
	readonly rest?: number;
}
const AWAY: Away = { away: true };

const isOneOf = (rejects: readonly Schema.Constraint[], failure: unknown) =>
	rejects.some((rejection) => Schema.is(rejection)(failure));

const rejectionCodec = ({ command }: ManyAction['action']) =>
	Schema.fromJsonString(
		Schema.toCodecJson(
			Schema.Union([...command.rejects, FieldUnseen]) as unknown as Schema.Codec<{
				readonly _tag: string;
			}>
		)
	);

const unfitFields = (error: unknown) => {
	if (!Schema.isSchemaError(error)) return 'its values together';
	const fields = readIssues(error.issue).issues.map(({ path: [field] = [] }) =>
		String(typeof field === 'object' ? field.key : field)
	);
	return [...new Set(fields)].join(', ');
};

const keyOf = (resource: string, action: string) => JSON.stringify([resource, action]);

const offeredOf = Effect.fn(function* (
	{ holds }: Pick<Setup<never, never>, 'holds'>,
	many: readonly ManyAction[]
) {
	const built = yield* Effect.forEach(many, (each) =>
		Effect.gen(function* () {
			const { listed, log, action, sender } = each;
			const offered: Offered = {
				...each,
				reader: yield* readerOf({ holds }, listed, log),
				sending: yield* sender as Context.Key<never, Sender>,
				list: yield* listed.rows.Progress as Context.Key<never, Progress>,
				own: yield* ownRowsOf(listed)
			};
			return [keyOf(listed.resourceName, action.actionName), offered] as const;
		})
	);
	return new Map(built);
});

const chunksOf = (ids: readonly string[]) =>
	Array.from({ length: Math.ceil(ids.length / 1000) }, (_, at) =>
		ids.slice(at * 1000, (at + 1) * 1000)
	);

const rightsOfMany = (
	session: Right,
	{ listed, action }: Pick<ManyAction, 'listed' | 'action'>
): readonly Right[] => {
	const { right } = listed.resource();
	return [session, right.list, right.record, ...rightsIn(action.command.middleware)];
};

const rightsOfLens = (
	{ listed }: Pick<ManyAction, 'listed'>,
	{ chosen }: KnownRun
): readonly Right[] => {
	const own = ownLensIn(listed, chosen);
	return own ? rightsOfOwn(own) : [];
};

const manyDoing = (session: Right, offered: Offered): Doing => {
	const { listed, list, action, sending } = offered;
	const rights = rightsOfMany(session, offered);
	const Command = action.command as unknown as new (input: object) => object;
	const failed: Settled = { outcome: 'failed', reason: null };
	return {
		listed,
		list,
		rightsFor: () => rights,
		rightsOfList: (run) => rightsOfLens(offered, run),
		reads: { many: offered },
		begin: Effect.fnUntraced(function* (key, run) {
			const asked = yield* Effect.option(Schema.decodeEffect(codecOfAsked(action))(run.input));
			if (Option.isNone(asked)) return ends('stopped', 'ActionGone');
			return ({ id, input }) =>
				Schema.decodeEffect(codecOfGiven(action))(input).pipe(
					Effect.map((given) => new Command({ ...(asked.value as object), ...(given as object) })),
					Effect.map((command) => ({ action, command, sending })),
					Effect.catchCause((cause) =>
						Effect.andThen(
							Effect.logError(
								`${key}/${id} does not fit ${action.command.tag} in ${unfitFields(Cause.squash(cause))}`
							),
							Effect.fail(failed)
						)
					),
					Effect.result
				);
		}),
		settledBy: Effect.fnUntraced(function* (_, failure) {
			if (failure instanceof RecordMissing) return { outcome: 'gone', reason: null } as const;
			if (!isOneOf(action.command.rejects, failure)) {
				yield* Effect.logError(`${action.actionName} ended with an unknown failure`, failure);
				return failed;
			}
			const reason = yield* Effect.orDie(Schema.encodeEffect(rejectionCodec(action))(failure));
			return { outcome: 'refused', reason } as const;
		})
	};
};

const importDoing = (importer: Importer): Doing => {
	const { listed, list, rightsFor, begin, claimOf, settledBy } = importer;
	return {
		listed,
		list,
		rightsFor,
		rightsOfList: () => [],
		claimOf,
		settledBy,
		reads: { file: importer },
		begin: (_, __, person, lines) =>
			Effect.map(
				begin(person, lines),
				(made) =>
					({ id }) =>
						Effect.succeed(made.get(id) ?? Result.fail({ outcome: 'failed', reason: null }))
			)
	};
};

interface Offers {
	readonly many: readonly ManyAction[];
	readonly importing: readonly Importing[];
	readonly works: readonly Working[];
	readonly searched: readonly Searched[];
}

const workOf = (
	setup: Setup<never, never>,
	{ PilasterRun, PilasterForgetRun }: Runs,
	{ many, importing, works, searched }: Offers
) =>
	Effect.gen(function* () {
		const { session, person: asking, holds } = setup;
		const served = yield* Effect.context<never>();
		const withPlaces = yield* openPlacesForGuards;
		const pace = yield* RunPace;
		const { waits } = pace;
		const runs = yield* PilasterRun;
		const rows = yield* openRunRows;
		const directory = yield* personNow;
		const receiving = yield* receivingOf(PilasterRun);
		const importers = yield* Effect.forEach(importing, (each) =>
			importerOf({ holds, person: asking }, each)
		);
		const { begun, dropped, ...working } = yield* worksOf(
			{ holds },
			{ works, searched },
			{ rows, pace }
		);
		const doings = new Map<string, Doing | WorkDoing>([
			...working.doings.map(
				([resource, action, doing]) => [keyOf(resource, action), doing] as const
			),
			...[...(yield* offeredOf({ holds }, many))].map(
				([name, offered]) => [name, manyDoing(session, offered)] as const
			),
			...importers.map(
				(importer) => [keyOf(importer.listed.resourceName, IMPORT), importDoing(importer)] as const
			)
		]);

		const offers = new Map(
			[...many, ...works].map(({ listed, action }) => [
				keyOf(listed.resourceName, action.actionName),
				action
			])
		);
		const nouns = new Map(
			[...many, ...importing].map(({ listed }) => [listed.resourceName, listed.resource().noun])
		);
		const tell = yield* tellingEnds;
		const tellEnd = Effect.fnUntraced(function* (key: string, end: RunEnd) {
			const run = knownRun(yield* runs.get(key));
			if (!run) return;
			const { by, resource, action } = run;
			yield* tell({
				key,
				end,
				person: by.id,
				name: action,
				count: countIn(run),
				action: offers.get(keyOf(resource, action)),
				noun: nouns.get(resource)
			});
		});

		const told = Effect.fnUntraced(function* (key: string) {
			const run = knownRun(yield* runs.get(key));
			if (!run || run.canceled) return ends('canceled');
			const offered = doings.get(keyOf(run.resource, run.action));
			if (!offered) return ends('stopped', 'ActionGone');
			if ((yield* rows.age(key)) * 1000 > pace.longest) return ends('stopped', 'TookTooLong');
			return { run, offered };
		});

		const eachSecond = <A>(look: Effect.Effect<A | null>): Effect.Effect<A> =>
			Effect.gen(function* () {
				while (true) {
					yield* Effect.sleep('1 second');
					const said = yield* Effect.exit(look);
					if (Exit.isSuccess(said) && said.value !== null) return said.value;
				}
			});

		const ending = (key: string) => Effect.map(told(key), (said) => (isEnd(said) ? said : null));

		const allowed = Effect.fnUntraced(function* (key: string) {
			const said = yield* told(key);
			if (isEnd(said)) return said;
			const { run, offered } = said;
			const read = 'working' in offered ? yield* rows.readBy(key) : [];
			const stillThere = read.filter((name) =>
				searched.some(({ listed }) => listed.resourceName === name)
			);
			const lostBy = (person: Person): Plain | null => {
				if ('working' in offered) {
					if (closedIn(setup, searched, offered.working, stillThere, person as never))
						return 'RightGone';
					return stillThere.length < read.length ? 'ListGone' : null;
				}
				const lacks = (rights: readonly Right[]) => !rights.every(holds(person as never));
				if (lacks(offered.rightsFor(run))) return 'RightGone';
				return lacks(offered.rightsOfList(run)) ? 'ListGone' : null;
			};
			const found = yield* directory(run.by.id).pipe(
				Effect.map((person) => ({ person, lost: person && lostBy(person) })),
				Effect.timeout(pace.directory),
				Effect.catchCause((cause) =>
					Effect.as(Effect.logWarning('The directory of people does not answer', cause), AWAY)
				),
				Effect.raceFirst(eachSecond(ending(key)))
			);
			if (isEnd(found) || 'away' in found) return found;
			const { person, lost } = found;
			if (!person) return ends('stopped', 'PersonGone');
			return lost ? ends('stopped', lost) : { run, offered, person };
		});

		const refused = (key: string) =>
			eachSecond(Effect.map(allowed(key), (may) => (isEnd(may) ? may : null)));

		const watched = <A, B = never>(
			key: string,
			taken: number,
			job: Effect.Effect<A>,
			beside: Effect.Effect<B> = Effect.never,
			moved: () => Moved | null = () => null
		) =>
			Effect.acquireUseRelease(
				Effect.forkChild(job),
				(fiber) =>
					Fiber.join(fiber).pipe(
						Effect.raceFirst(beside),
						Effect.raceFirst(
							eachSecond(
								Effect.gen(function* () {
									const said = yield* ending(key);
									const { stale } = yield* rows.hold(key, taken, waits, moved());
									return said ?? (stale ? AWAY : null);
								})
							)
						),
						Effect.raceFirst(refused(key))
					),
				Fiber.interrupt
			);

		const databaseAnswers = (key: string) =>
			Effect.map(Effect.exit(Effect.andThen(runs.get(key), rows.age(key))), Exit.isSuccess);

		const lineOf = (
			key: string,
			{ action }: ManyAction,
			{ record, withheld, available }: Effect.Success<ReturnType<Reader['known']>>[number]
		): Effect.Effect<PlannedLine, Schema.SchemaError> => {
			const { id } = record;
			const reasoned = (outcome: Outcome, reason: { readonly _tag: string }) =>
				Effect.map(Schema.encodeEffect(rejectionCodec(action))(reason), (reason) => ({
					id,
					input: null,
					settled: { outcome, reason }
				}));
			const offer = (available as Readonly<Record<string, Availability>>)[action.actionName];
			if (offer?._tag === 'Blocked') return reasoned('notNow', offer.reason);
			if (offer?._tag !== 'Open')
				return Effect.succeed({ id, input: null, settled: { outcome: 'notNow', reason: null } });
			const field = Object.values(action.given).find(
				(source) => typeof source === 'string' && withheld.includes(source)
			);
			if (typeof field === 'string') return reasoned('refused', new FieldUnseen({ field }));
			const given = Object.fromEntries(givenFrom(action, { record, newId: crypto.randomUUID() }));
			return Schema.encodeEffect(codecOfGiven(action))(given).pipe(
				Effect.map((input): PlannedLine => ({ id, input, settled: null })),
				Effect.catch((error) =>
					Effect.as(
						Effect.logError(
							`${key}/${id} does not fit ${action.command.tag} in ${unfitFields(error)}`
						),
						{ id, input: null, settled: { outcome: 'failed' as const, reason: null } }
					)
				)
			);
		};

		const chosenLines = Effect.fnUntraced(function* (
			key: string,
			{ offered, person }: Allowed<Offered>,
			ids: readonly string[]
		) {
			const unread = new Set<string>();
			const found = yield* offered.reader.known(person, { ids, unread });
			const lines = yield* Effect.forEach(found, (row) => lineOf(key, offered, row));
			const known = new Map(lines.map((line) => [line.id, line]));
			return [...new Set(ids)].map((id): PlannedLine => {
				const outcome = unread.has(id) ? 'failed' : 'gone';
				return known.get(id) ?? { id, input: null, settled: { outcome, reason: null } };
			});
		});

		const matchingLines = Effect.fnUntraced(function* (
			key: string,
			{ offered, person }: Allowed<Offered>,
			{ except, ...filtered }: Filtered & Leaving
		) {
			const stays = new Set(except);
			const lines: PlannedLine[] = [];
			const at = yield* Clock.currentTimeMillis;
			let id: string | null = null;
			while (true) {
				const found: Effect.Success<ReturnType<Reader['after']>> = yield* offered.reader.after(
					person,
					{ ...filtered, id, at, take: pace.read }
				);
				const taken = found.filter(({ record }) => !stays.has(record.id));
				lines.push(...(yield* Effect.forEach(taken, (row) => lineOf(key, offered, row))));
				id = found.at(-1)?.record.id ?? null;
				if (found.length < pace.read) return lines;
			}
		});

		const linesOf = (key: string, may: Allowed<Offered>, ids: readonly string[]) =>
			Effect.map(
				Effect.forEach(chunksOf(ids), (chunk) => chosenLines(key, may, chunk)),
				(lines) => lines.flat()
			);

		const ownLines = Effect.fnUntraced(function* (
			key: string,
			may: Allowed<Offered>,
			read: OwnRows,
			{ except, ...filtered }: Filtered & Leaving
		) {
			const ids = yield* read(filtered).pipe(
				Effect.provideService(asking as unknown as Context.Key<never, unknown>, may.person),
				Effect.catch((failure) =>
					Effect.andThen(
						Effect.logError(`The list of the run ${key} refused to answer`, failure),
						Effect.fail(ends('stopped', 'ListRefused'))
					)
				)
			);
			const stays = new Set(except);
			return yield* linesOf(
				key,
				may,
				[...ids].filter((id) => !stays.has(id))
			);
		});

		const plan = (key: string, may: Allowed<Offered>) =>
			Effect.gen(function* () {
				const { listed } = may.offered;
				yield* rows.reads(key, listed.resourceName);
				if (lacksLens(listed, may.run.chosen) || lacksFilter(listed, may.run.chosen))
					return ends('stopped', 'ListGone');
				const read = Schema.decodeEffect(codecOfChosen(may.offered))(may.run.chosen);
				const chosen = yield* Effect.catch(read, (error) =>
					Effect.andThen(
						Effect.logError(`This release cannot read what the run ${key} was given`, error),
						Effect.fail(ends('stopped', 'ActionGone'))
					)
				);
				const own = may.offered.own.get(String(lensNamedIn(chosen)));
				const lines = yield* 'ids' in chosen
					? chosenLines(key, may, chosen.ids)
					: 'run' in chosen
						? Effect.flatMap(rows.made(chosen.run), (ids) => linesOf(key, may, ids))
						: own
							? ownLines(key, may, own, chosen)
							: matchingLines(key, may, chosen);
				return (yield* rows.plan(key, lines)) ? null : AWAY;
			}).pipe(
				Effect.catch((failure) => {
					if (isEnd(failure)) return Effect.succeed(failure);
					if (failure instanceof RightMissing) return Effect.succeed(ends('stopped', 'RightGone'));
					if (failure instanceof LensMissing) return Effect.succeed(ends('stopped', 'ListGone'));
					return failure instanceof FieldUnseen
						? Effect.succeed(closed(failure.field))
						: Effect.die(failure);
				}),
				Effect.timeout(pace.reading),
				Effect.orDie
			);

		const attempted = Effect.fnUntraced(function* (
			key: string,
			job: Effect.Effect<RunEnd | Away | null>
		) {
			const begun = yield* rows.begin(key, waits);
			if (begun > waits.length + 1) return ends('failed', 'Died');
			return yield* Effect.gen(function* () {
				const exit = yield* Effect.exit(job);
				if (Exit.isSuccess(exit)) {
					if (exit.value === null || isEnd(exit.value)) return exit.value;
					yield* surely(rows.giveBack(key));
					if (exit.value.rest !== undefined) yield* surely(rows.rest(key, exit.value.rest));
					return null;
				}
				if (!(yield* databaseAnswers(key))) {
					yield* surely(rows.giveBack(key));
					return null;
				}
				yield* Effect.logError(`An attempt of the run ${key} failed`, exit.cause);
				yield* rows.again(key, waits);
				return null;
			}).pipe(Effect.onInterrupt(() => rows.giveBack(key)));
		});

		const readRows = (key: string, taken: number, may: Allowed<Offered>) =>
			attempted(key, watched(key, taken, plan(key, may)));

		const makeResult = Effect.fnUntraced(function* (
			key: string,
			taken: number,
			{ run, offered }: Allowed<WorkDoing>
		) {
			const ended = yield* rows.ended(key);
			if (ended) return ended;
			const job = Effect.gen(function* () {
				const { made, ended, moved } = yield* begun({
					key,
					taken,
					run,
					offered,
					asker: Effect.map(allowed(key), (may) => ('person' in may ? may.person : may))
				});
				return yield* watched(key, taken, made, ended, moved);
			});
			return yield* attempted(key, job);
		});

		const sendTurn = Effect.fnUntraced(function* (
			key: string,
			{ run, offered, person }: Allowed,
			holding: Holding[]
		) {
			const { list, listed, claimOf } = offered;
			const open = yield* rows.open(key, pace.inATurn);
			if (open.length === 0) {
				const { count, wait } = yield* rows.left(key);
				if (count === 0) return ends('done');
				yield* rows.rest(key, wait);
				return null;
			}
			const waitForList = Effect.gen(function* () {
				const late = yield* stillLate(list, holding, pace.listed);
				const now = yield* Clock.currentTimeMillis;
				const claims = late.filter(({ holds, until }) => holds.length > 0 && now < until);
				holding.splice(0, Infinity, ...claims);
			});
			yield* waitForList;
			const until = (yield* Clock.currentTimeMillis) + pace.turn;
			const spent = open.filter(({ tries }) => tries > waits.length);
			const ready = open.filter((line) => !spent.includes(line));
			const fresh = ready.filter(({ cut }) => !cut);
			const oneByOne = fresh.length === 0;
			const makes = yield* offered.begin(key, run, person, ready);
			if (isEnd(makes)) return makes;
			const known = spent.map(({ id, mark }): SettledLine => ({
				id,
				mark,
				outcome: 'failed',
				reason: null
			}));
			const settle = Effect.suspend(() => rows.settle(key, known));
			const among = oneByOne ? ready : fresh;
			const claims = new Map<OpenLine, Claim>();
			if (claimOf)
				for (const line of among) {
					const made = yield* makes(line);
					if (Result.isSuccess(made)) claims.set(line, claimOf(made.success));
				}
			const claimed = (line: OpenLine) => claims.get(line) ?? { holds: [], needs: [] };
			const first = firstToClaim(among, claimed, holding);
			if (among.length > 0 && first.length === 0) yield* rows.rest(key, 1);
			const its = `${listed.origin.aggregate.aggregateName}/`;
			let isRefused = false;
			let isFilling = false;
			yield* Effect.forkScoped(
				Effect.map(refused(key), () => {
					isRefused = true;
				})
			);
			const sendOne = Effect.fnUntraced(function* (line: OpenLine) {
				if (isRefused || isFilling || (yield* Clock.currentTimeMillis) > until) return [];
				const { id, mark } = line;
				const made = yield* makes(line);
				if (Result.isFailure(made)) {
					known.push({ id, mark, ...made.failure });
					return [];
				}
				const { action, command, sending } = made.success;
				const exit = yield* rows.sending(key, id, waits).pipe(
					Effect.andThen(
						sending
							.send(command, { commandId: `${key}/${id}/${mark}` })
							.pipe(withStanding(action.command, person, command as never), withPlaces)
					),
					Effect.provideService(asking as unknown as Context.Key<never, unknown>, person),
					Effect.provideService(WhileFilling, 'pauses'),
					Effect.result,
					Effect.timeout(pace.command),
					Effect.onInterrupt(() => rows.unsent(key, [id])),
					Effect.exit
				);
				if (Exit.isFailure(exit)) {
					if (Cause.squash(exit.cause) === STILL_FILLS) {
						isFilling = true;
						yield* surely(rows.unsent(key, [id]));
						return [];
					}
					yield* Effect.logError(`${key}/${id} died`, exit.cause);
					return [id];
				}
				const said = exit.value;
				const settled: Settled = Result.isSuccess(said)
					? { outcome: 'done', reason: null }
					: yield* offered.settledBy(line, said.failure, person);
				known.push({ id, mark, ...settled });
				if (oneByOne) yield* surely(settle);
				if (Result.isSuccess(said)) {
					const until = (yield* Clock.currentTimeMillis) + pace.claimed;
					for (const receipt of said.success.commits)
						if (receipt.stream.startsWith(its))
							holding.push({ holds: claimed(line).holds, receipt, until });
				}
				return [];
			});
			yield* Effect.gen(function* () {
				const died = (yield* Effect.forEach(first, sendOne, {
					concurrency: oneByOne ? 1 : pace.atOnce
				})).flat();
				if (died.length > 0) {
					const isAway = !(yield* databaseAnswers(key));
					yield* surely(isAway ? rows.unsent(key, died) : rows.later(key, died, waits));
				}
				yield* surely(settle);
				if (isFilling) yield* rows.rest(key, 1);
			}).pipe(Effect.onInterrupt(() => settle));
			yield* waitForList;
			return null;
		}, Effect.scoped);

		const work = Effect.fnUntraced(function* (key: string, taken: number, holding: Holding[]) {
			const may = yield* allowed(key);
			if (isEnd(may)) return may;
			if ('away' in may) return AWAY;
			const { offered } = may;
			if ('working' in offered) return yield* makeResult(key, taken, { ...may, offered });
			const { total } = yield* rows.stands(key);
			const { reads } = offered;
			return yield* total === null && 'many' in reads
				? readRows(key, taken, { ...may, offered: reads.many })
				: sendTurn(key, { ...may, offered }, holding);
		});

		const forAWhile = Effect.fnUntraced(function* (key: string, holding: Holding[]) {
			const until = (yield* Clock.currentTimeMillis) + pace.part;
			const run = knownRun(yield* runs.get(key));
			if (!run) return ends('canceled');
			const { by, resource, action } = run;
			const doing = doings.get(keyOf(resource, action));
			const lane = doing && 'working' in doing ? 'works' : 'actions';
			yield* rows.enter(key, { person: by.id, resource, action, chosen: countIn(run), lane });
			const ended = yield* rows.ended(key);
			if (ended) return ended;
			const taken = new Set<number>();
			let receives = action === IMPORT && (yield* rows.stands(key)).total === null;
			if (receives) {
				yield* rows.reads(key, resource);
				yield* rows.rest(key, pace.silent / 1000);
			}
			let checked = 0;
			let importer: Importer | null = null;
			while ((yield* Clock.currentTimeMillis) < until) {
				if ((yield* Clock.currentTimeMillis) - checked >= 1000) {
					const said: Effect.Success<ReturnType<typeof allowed>> = yield* allowed(key);
					if (isEnd(said)) return said;
					if ('away' in said) {
						yield* Effect.sleep('1 second');
						continue;
					}
					checked = yield* Clock.currentTimeMillis;
					const { offered } = said;
					importer = 'reads' in offered && 'file' in offered.reads ? offered.reads.file : null;
				}
				if (receives && importer) {
					const said = yield* receiving.receive(key, importer, taken, pace.silent);
					if (isEnd(said)) return said;
					if (said === null) yield* Effect.sleep('250 millis');
					else receives = false;
					continue;
				}
				const { ahead, wait, taken: turn } = yield* rows.turn(key);
				if (ahead > 0 || wait > 0) {
					yield* Effect.sleep(
						ahead > 0 ? Math.min(ahead * 100, 2000) : Math.min(wait * 1000, 1000)
					);
					continue;
				}
				const said = yield* Effect.ensuring(work(key, turn, holding), rows.leave(key, turn));
				if (said && isEnd(said)) return said;
				if (said) checked = 0;
			}
			return null;
		});

		const close = Effect.fnUntraced(function* (key: string, end: RunEnd) {
			yield* receiving.close(key);
			yield* rows.end(key, end);
			yield* tellEnd(key, end);
			yield* dropped(key, false);
		});

		const forget = Effect.fnUntraced(function* (key: string, commandId: string) {
			const at = (expectedVersion: number): Effect.Effect<unknown> =>
				runs
					.import(key, [new PilasterRunForgotten({ id: key })], {
						commandId,
						expectedVersion
					})
					.pipe(
						Effect.catchTag('UnexpectedVersion', ({ version }) => at(version)),
						Effect.orDie
					);
			yield* at(1);
			yield* Effect.orDie(
				Effect.flatMap(
					runs.rewrite(key, new PilasterForgetRun(), { rewriteId: 'forgotten' }),
					runs.rewritten
				)
			);
			yield* rows.forget(key);
		});

		const steps = Effect.fn(function* ({ key }: { readonly key: string }) {
			const holding: Holding[] = [];
			let end: RunEnd | null = null;
			for (let part = 1; end === null; part += 1)
				end = yield* step(`part ${part}`, Schema.NullOr(RunEnd), forAWhile(key, holding));
			yield* step('end', Schema.Void, close(key, end));
			yield* DurableClock.sleep({ name: 'kept', duration: pace.kept });
			const mark = yield* step(
				'mark',
				Schema.String,
				Effect.sync(() => crypto.randomUUID())
			);
			yield* step('forget', Schema.Void, forget(key, `forgotten/${mark}`));
			let hasFile = yield* step(
				'left',
				Schema.Boolean,
				Effect.map(rows.spentFiles(key), (files) => files.length > 0)
			);
			for (let ask = 1; hasFile; ask += 1) {
				hasFile = !(yield* step(`file ${ask}`, Schema.Boolean, dropped(key, true)));
				if (!hasFile) return;
				const hours = Math.min(2 ** (ask - 1), LONGEST_AGAIN);
				yield* DurableClock.sleep({ name: `again ${ask}`, duration: hours * pace.again });
			}
		});
		type Own = Context.Context<Effect.Services<ReturnType<typeof steps>>>;
		return (asked: { readonly key: string }) =>
			Effect.updateContext(steps(asked), (own: Own) => Context.merge(served, own));
	});

const Counted = Schema.Union([
	Schema.Struct({ chosen: Schema.Struct({ ids: Schema.Array(Schema.String) }) }),
	Schema.Struct({ action: Schema.Literal(IMPORT), input: Schema.Struct({ rows: Schema.Int }) })
]);
const countIn = (run: KnownRun) =>
	Option.match(Schema.decodeUnknownOption(Counted)(run), {
		onNone: () => null,
		onSome: (counted) =>
			'chosen' in counted ? new Set(counted.chosen.ids).size : counted.input.rows
	});

interface Reasoned {
	readonly outcome: Outcome | 'left';
	readonly reason: string | null;
}

const groupedByReason = <Line extends Reasoned>(lines: readonly Line[]) => {
	const nameOf = ({ outcome, reason }: Reasoned) => `${outcome} ${reason ?? ''}`;
	const often = new Set(
		[...Map.groupBy(lines, nameOf)]
			.sort(([, a], [, b]) => b.length - a.length)
			.slice(0, GROUPS)
			.map(([name]) => name)
	);
	const reasonOf = (line: Line) => (often.has(nameOf(line)) ? line.reason : null);
	const grouped = Map.groupBy(lines, (line) => nameOf({ ...line, reason: reasonOf(line) }));
	return [...grouped.values()].flatMap((among) => {
		const [first] = among;
		const outcome = first?.outcome as RunLeftOut['outcome'];
		return first ? [{ outcome, reason: reasonOf(first), among }] : [];
	});
};

const inOrder = (groups: ReadonlyArray<RunAnswer['leftOut'][number]>) =>
	groups.toSorted(
		(a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome) || b.count - a.count
	);

const importGroupsOf = (lines: readonly LeftOutLine[], isTold: boolean): RunAnswer['leftOut'] => {
	const told = lines.map(({ settled }): Reasoned => {
		const said = isTold ? saidIn(settled?.reason ?? null) : null;
		return { outcome: settled?.outcome ?? 'left', reason: said && (said.among ?? said.text) };
	});
	return inOrder(
		groupedByReason(told).map(({ outcome, reason, among }) => ({
			outcome,
			text: reason,
			rejection: null,
			count: among.length,
			records: []
		}))
	);
};

const UNSEEN = 'It needs a value that is closed to you.';

const answerOf = (
	{ session, person: asking, holds }: Setup<never, never>,
	{ PilasterRun }: Runs,
	{ many, importing }: Offers
) =>
	Effect.gen(function* () {
		const runs = yield* PilasterRun;
		const rows = yield* openRunRows;
		const offers = yield* offeredOf({ holds }, many);

		const titlesOf = Effect.fnUntraced(function* (
			offered: Offered | undefined,
			person: Person,
			ids: readonly string[]
		) {
			if (!offered) return null;
			const unread = new Set<string>();
			const found = yield* Effect.forEach(chunksOf(ids), (ids) =>
				offered.reader.titles(person, { ids, unread })
			).pipe(Effect.catchTag('RightMissing', () => Effect.succeed(null)));
			return (
				found &&
				new Map<string, string | null>([
					...[...unread].map((id) => [id, null] as const),
					...found.flat().map(({ id, title }) => [id, title] as const)
				])
			);
		});

		const textOf = Effect.fnUntraced(function* (
			offered: Offered | undefined,
			reason: string | null
		) {
			if (!offered || reason === null) return null;
			const { action } = offered;
			const rejection = yield* Effect.option(Schema.decodeEffect(rejectionCodec(action))(reason));
			if (Option.isNone(rejection)) return null;
			if (rejection.value instanceof FieldUnseen) return UNSEEN;
			const now = yield* Clock.currentTimeMillis;
			return refusalText(action, rejection.value, { now }).text;
		});

		const leftOutOf = Effect.fnUntraced(function* (
			offered: Offered | undefined,
			person: Person,
			lines: readonly LeftOutLine[]
		) {
			const here = lines.flatMap(({ id, settled }) =>
				id === null || settled?.outcome === 'gone' ? [] : [id]
			);
			const titles = yield* titlesOf(offered, person, here);
			const seen = lines.map(({ id, settled }) => {
				const { outcome, reason } = settled ?? { outcome: 'left' as const, reason: null };
				if (!titles) return { id: null, outcome, reason: null };
				return id !== null && outcome !== 'gone' && titles.has(id)
					? { id, outcome, reason }
					: { id: null, outcome: 'gone' as const, reason: null };
			});
			const groups = yield* Effect.forEach(groupedByReason(seen), ({ outcome, reason, among }) =>
				Effect.map(textOf(offered, reason), (text) => {
					return {
						outcome,
						text,
						rejection: reason === null ? null : (JSON.parse(reason) as RunLeftOut['rejection']),
						count: among.length,
						records: among
							.flatMap(({ id }) => (id === null ? [] : [{ id, title: titles?.get(id) ?? null }]))
							.slice(0, NAMED)
					};
				})
			);
			return {
				leftOut: inOrder(groups),
				again: [
					...seen.filter(({ outcome }) => outcome === 'left'),
					...seen.filter(({ outcome }) => outcome !== 'left')
				]
					.flatMap(({ id }) => (id === null ? [] : [id]))
					.slice(0, TRIED_AGAIN)
			};
		});

		return Effect.fn(function* ({ id }: { readonly id: string }) {
			const person = yield* asking as unknown as Effect.Effect<Person>;
			const run = knownRun(yield* runs.get(id));
			if (run?.by.id !== person.id) return yield* new PilasterRunMissing();
			const { resource, action, chosen } = run;
			const offered = offers.get(keyOf(resource, action));
			const isOfWork = chosen === null && action !== IMPORT;
			const rights = offered && [...rightsOfMany(session, offered), ...rightsOfLens(offered, run)];
			const isTold =
				action === IMPORT
					? importing.some(
							(each) =>
								each.listed.resourceName === resource &&
								mayImport(holds, person, each, existingIn(run))
						)
					: rights?.every(holds(person as never)) === true;
			const input = isTold || isOfWork ? run.input : null;
			const end = yield* rows.ended(id);
			const { done, ...standing } = yield* rows.stands(id);
			const stands = standsOf(end, standing);
			const answer = { resource, action, input, stands, done, leftOut: [], again: [] };
			if (!end) return answer satisfies RunAnswer;
			const lines = yield* rows.leftOut(id);
			if (action === IMPORT)
				return {
					...answer,
					leftOut: importGroupsOf(lines, isTold),
					made: (yield* rows.made(id)).length
				} satisfies RunAnswer;
			return {
				...answer,
				...(yield* leftOutOf(isTold ? offered : undefined, person, lines))
			} satisfies RunAnswer;
		});
	});

const resultOf = (setup: Setup<never, never>, { PilasterRun }: Runs, { works, searched }: Offers) =>
	Effect.gen(function* () {
		const runs = yield* PilasterRun;
		const rows = yield* openRunRows;
		const opened = yield* openedFor(rows);
		return Effect.fn(function* ({ id }: { readonly id: string }) {
			const person = yield* setup.person as unknown as Effect.Effect<Person>;
			const run = knownRun(yield* runs.get(id));
			const work = run && workIn(works, run);
			if (!work || run?.by.id !== person.id) return yield* new PilasterRunMissing();
			const kept = yield* rows.result(id);
			const closed = closedIn(setup, searched, work, kept.reads, person as never);
			return yield* closed ?? opened(id, kept);
		});
	});

export const runsLive = (setup: Setup<never, never>, runs: Runs, offers: Offers) =>
	Layer.mergeAll(
		checkServed(
			['aggregates', 'PilasterRun', runs.PilasterRun as never],
			['sagas', 'PilasterRunWork', PilasterRunWork as never],
			['aggregates', 'PilasterImports', PilasterImports as never],
			['aggregates', 'PilasterImportPart', PilasterImportPart as never]
		),
		implement(
			runs.PilasterRunBegins,
			Effect.map(
				PilasterRunWork,
				(work) =>
					({ event }: { readonly event: PilasterRunStarted }) =>
						Effect.asVoid(work.start(event.id, {}))
			)
		),
		implement<WorkflowEngine | WorkflowInstance>(PilasterRunWork, workOf(setup, runs, offers)),
		implement(runs.PilasterRunAnswer, answerOf(setup, runs, offers)),
		implement(runs.PilasterResult, resultOf(setup, runs, offers))
	);
