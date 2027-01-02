import * as Domain from '@alchemy.run/domain';
import type { AnyDefinition } from '@alchemy.run/domain/Decision';
import type { Progress } from '@alchemy.run/domain/Projection';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	passedIn,
	isMadeAtEachCall,
	isUnusedValue,
	leadingTo,
	offersIn,
	refuse,
	secretIn,
	secretsIn,
	spread,
	textsOf,
	unusedIn,
	useIn,
	type ImportAsked,
	type ImportChecked,
	type ImportLeft,
	type AnyAction,
	type Right
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Read } from './deciding.ts';
import { implement } from './handling.ts';
import { checkImport } from './import-checks.ts';
import { existingIn, mayImport, rightsFor } from './import-deciding.ts';
import { keyIn, looksOf } from './import-looks.ts';
import { hostOf } from './import-receiving.ts';
import {
	importTextsOf,
	saidIn,
	saying,
	type Built,
	type Refusals,
	type Today
} from './import-texts.ts';
import {
	ImportInput,
	isUsableId,
	MOST_ROWS,
	PilasterImportRefused,
	type Importing,
	type ImportParts,
	type ImportRow
} from './import.ts';
import { nameOfRead } from './named.ts';
import { decisionOn } from './origin.ts';
import { openPlacesForGuards, readerOf, type Person } from './reader.ts';
import { contestedIn, type Claim } from './run-claims.ts';
import type { OpenLine, Settled } from './run-rows.ts';
import { IMPORT, knownRun, PilasterRunMissing, type KnownRun, type Runs } from './run.ts';
import { fitsSecret } from './secrets.ts';
import { withheldFrom, type AnyRecord } from './sight.ts';
import { WhileFilling, withStanding } from './standing.ts';
import { openRunRows } from './store.ts';

type Rejected = { readonly _tag: string };
const UNREAD = { outcome: 'failed', reason: null } as const satisfies Settled;

export interface Sender {
	readonly send: (
		command: object,
		options: { readonly commandId: string }
	) => Effect.Effect<
		{ readonly commits: ReadonlyArray<{ readonly stream: string; readonly version: number }> },
		Rejected
	>;
}

const senderIn = ({ listed: { origin } }: Importing, { command }: AnyAction) =>
	decisionOn(origin.aggregate, command) ??
	refuse(`${origin.aggregate.aggregateName} does not take ${command.tag}`);

const TEXT = Domain.Sealed(Schema.String);

export const importerOf = (
	setup: Pick<Setup<never, never>, 'holds'> & { readonly person: unknown },
	importing: Importing
) =>
	Effect.gen(function* () {
		const { listed, log, by, create, update } = importing;
		const asking = setup.person as Context.Key<never, Person>;
		const withPlaces = yield* openPlacesForGuards;
		const reader = yield* readerOf(setup, listed, log);
		const looks = yield* looksOf(setup, importing, reader);
		const texts = importTextsOf(importing);
		const [creates, updates] = [senderIn(importing, create), senderIn(importing, update)];
		const sends = {
			create: yield* creates as unknown as Context.Key<never, Sender>,
			update: yield* updates as unknown as Context.Key<never, Sender>
		};
		const definitions: Readonly<Record<keyof typeof sends, AnyDefinition>> = {
			create: creates.definition,
			update: updates.definition
		};
		const { fields } = looks;
		const secrets = secretsIn(fields);
		const vault = yield* Effect.serviceOption(Domain.Vault);
		const secretsUnfit = Effect.fnUntraced(function* (values: ImportRow['values']) {
			const found = yield* Effect.forEach(secrets, (field) =>
				Effect.gen(function* () {
					const box = values[field];
					const secret = secretIn(fields[field]);
					if (!box || !secret || Option.isNone(vault)) return [];
					const text = yield* vault.value.open(TEXT, box as never);
					return Option.exists(text, (read) => fitsSecret(secret.value, () => read))
						? []
						: [{ fields: [field], text: texts.unfitText(field, false) }];
				})
			);
			return found.flat();
		});

		const refusedBy = (refusals: Refusals): Settled => ({
			outcome: 'refused',
			reason: saying({ text: texts.sentenceOf(refusals) })
		});

		const read = <A>(what: string, reading: () => A): Effect.Effect<A | null> =>
			Effect.sync(reading).pipe(
				Effect.catchDefect((defect) =>
					Effect.as(Effect.logError(`The server could not read ${what}`, defect), null)
				)
			);

		const builtFrom = (given: Parameters<typeof texts.commandFor>[0], today: Today = {}) =>
			Result.flatMap(texts.commandFor(given, today), (built) => {
				const { keyOf } = definitions[built.action === create ? 'create' : 'update'];
				const odd = Object.values(keyOf(built.command))
					.flat()
					.filter((id) => !isUsableId(id))
					.map((id) => JSON.stringify(id));
				const at = Object.entries(given.values).flatMap(([field, value]) =>
					odd.some((id) => JSON.stringify(value).includes(id)) ? [field] : []
				);
				return odd.length > 0 ? Result.fail(texts.nobodyWith(at)) : Result.succeed(built);
			});

		const contested = contestedIn(listed);
		const claimOf = ({
			action,
			command
		}: {
			readonly action: AnyAction;
			readonly command: object;
		}) => {
			const { keyOf } = definitions[action === create ? 'create' : 'update'];
			const named = keyOf(command);
			const claimed = contested.flatMap(({ field, isHeld, table }) =>
				[named[nameOfRead(field)] ?? []].flat().map((id) => ({ isHeld, id: `${table}/${id}` }))
			);
			return {
				holds: claimed.filter(({ isHeld }) => isHeld).map(({ id }) => id),
				needs: claimed.map(({ id }) => id)
			} satisfies Claim;
		};

		const storedAmong = (states: readonly unknown[]) =>
			states.flatMap((state) => listed.origin.storedIn(state) ?? []);

		const rightsOfRun = (run: KnownRun): readonly Right[] => rightsFor(importing, existingIn(run));

		const begin = Effect.fnUntraced(function* (person: Person, lines: readonly OpenLine[]) {
			const open = lines.map((line) => ({
				...line,
				values: JSON.parse(line.input) as ImportRow['values']
			}));
			const keys = open.flatMap(({ revision, values }) =>
				revision === null ? (keyIn(by, values) ?? []) : []
			);
			const found = yield* looks.byKey(person, keys);
			const states = yield* looks.statesNow(
				open.flatMap(({ id, revision, values }) =>
					revision !== null && texts.hasList(values) ? [id] : []
				)
			);
			const seen = [...states.values()].filter((state) => looks.isSeen(person, state));
			const rows = yield* reader.rowsOf(person, storedAmong(seen));
			const today = new Map(rows.map(({ record }) => [record.id, record]));
			const lineOf = Effect.fnUntraced(function* (line: (typeof open)[number]) {
				const met = line.revision === null ? (found.get(keyIn(by, line.values)) ?? []) : [];
				if (met.length > 0 && !met.includes(line.id)) {
					const settled: Settled =
						met.length === 1
							? { outcome: 'notNow', reason: saying(texts.there) }
							: refusedBy(texts.severalWith(keyIn(by, line.values), met.length));
					return Result.fail({ ...settled, met });
				}
				const made = yield* read(`the row of ${line.id}`, () =>
					Result.mapBoth(builtFrom(line, today.get(line.id)), {
						onFailure: (refusals) => ({ ...refusedBy(refusals), met }),
						onSuccess: (built) => ({
							...built,
							sending: built.action === create ? sends.create : sends.update
						})
					})
				);
				const judged = made ?? Result.fail({ ...UNREAD, met });
				if (Result.isFailure(judged)) return judged;
				const unread = Effect.as(
					Effect.logError(`The server could not open the secret in the row of ${line.id}`),
					UNREAD
				);
				const wrong: Settled | undefined = yield* secretsUnfit(line.values).pipe(
					Effect.map((refusals) => (refusals.length > 0 ? refusedBy(refusals) : undefined)),
					Effect.catch(() => unread),
					Effect.catchDefect(() => unread)
				);
				return wrong ? Result.fail({ ...wrong, met }) : judged;
			});
			const settled = yield* Effect.forEach(open, lineOf);
			return new Map(open.map((line, at) => [line.id, settled[at]!] as const));
		});

		const settledBy = Effect.fnUntraced(function* (
			{ id }: Pick<OpenLine, 'id'>,
			failure: Rejected,
			person: Person
		) {
			const known = [...create.command.rejects, ...update.command.rejects];
			if (!known.some((rejection) => Schema.is(rejection)(failure))) {
				yield* Effect.logError(`An import ended with an unknown failure`, failure);
				return UNREAD;
			}
			if (failure._tag === 'RecordMissing')
				return { outcome: 'gone', reason: saying(texts.gone) } as const;
			if (failure._tag === 'RecordExists') {
				const states = yield* looks.statesOf([id]);
				if (looks.isSeen(person, states.get(id)))
					return { outcome: 'notNow', reason: saying(texts.there) } as const;
			}
			return (
				(yield* read(`the answer for ${id}`, () => refusedBy(texts.refusalsOf(failure)))) ?? UNREAD
			);
		});

		const readBy = new Set(Object.values(definitions).flatMap(({ reads }) => Object.values(reads)));
		const hosts = new Map(
			yield* Effect.forEach(readBy, (aggregate) =>
				Effect.map(hostOf(aggregate), (host) => [aggregate as unknown, host] as const)
			)
		);

		const refusalOf = Effect.fnUntraced(function* (
			person: Person,
			{ action, command }: Built,
			stateOf: (aggregate: unknown, id: string) => Effect.Effect<unknown>
		) {
			const { reads, keyOf, decide } = definitions[action === create ? 'create' : 'update'];
			const readAt = (name: string) => (id: string) =>
				Effect.map(stateOf(reads[name], id), (state): Read => ({
					id,
					state,
					version: 0,
					record: (event) => event
				}));
			const said = yield* Effect.gen(function* () {
				const keys = keyOf(command);
				const read = yield* Effect.forEach(Object.keys(reads), (name) => {
					const ids = keys[name] ?? [];
					const reading: Effect.Effect<Read | readonly Read[]> =
						typeof ids === 'string' ? readAt(name)(ids) : Effect.forEach(ids, readAt(name));
					return Effect.map(reading, (found) => [name, found] as const);
				});
				const now = DateTime.makeUnsafe(yield* Clock.currentTimeMillis);
				const decided = decide(Object.fromEntries(read) as never, command, {
					commandId: 'check',
					now
				});
				return yield* decided as Effect.Effect<unknown, Rejected>;
			}).pipe(
				withStanding(action.command, person, command),
				withPlaces,
				Effect.provideService(WhileFilling, 'passes'),
				Effect.provideService(asking, person),
				Effect.result
			);
			if (Result.isFailure(said)) return { rejection: said.failure, record: undefined };
			const [event] = said.success as readonly unknown[];
			return {
				rejection: null,
				record: event ? listed.origin.recordOf(event as never) : undefined
			};
		});

		const fits = (field: string, value: unknown) =>
			Schema.is(Schema.toType(fields[field] ?? Schema.Never))(value);
		const told = (refusals: Refusals) => ({
			refusals,
			reason: refusals.length === 0 ? null : texts.sentenceOf(refusals)
		});
		const freshOf = ({ line, own }: Pick<ImportAsked, 'line' | 'own'>) =>
			({
				line,
				id: own,
				revision: null,
				met: [],
				how: null,
				values: {},
				record: null,
				labels: {},
				followed: {},
				unique: {},
				archived: false
			}) as const;

		const unfitIn = ({ id, own, values, names, unread }: ImportAsked): Refusals => {
			if (!isUsableId(id ?? own)) return texts.unfitId;
			const strange = [...Object.keys(values), ...Object.keys(names), ...unread].filter(
				(field) => !Object.hasOwn(fields, field)
			);
			return strange.length > 0 ? texts.strange([...new Set(strange)]) : [];
		};

		const checkFit = Effect.fnUntraced(function* (person: Person, asked: readonly ImportAsked[]) {
			const named = Map.groupBy(
				asked.flatMap(({ names }) => Object.entries(names)),
				([field]) => field
			);
			const called = new Map(
				yield* Effect.forEach(named, ([field, among]) =>
					Effect.map(
						looks.called(person, field, new Set(among.map(([, name]) => name))),
						(found) => [field, found] as const
					)
				)
			);
			const rows = asked.map((row) => {
				const values = new Map(Object.entries(row.values));
				const lost: Array<Refusals[number]> = [];
				for (const [field, name] of Object.entries(row.names)) {
					const { found, noun } = called.get(field) ?? { found: new Map(), noun: undefined };
					const [id, ...others]: readonly string[] = found.get(name) ?? [];
					if (id !== undefined && others.length === 0) values.set(field, id);
					else
						lost.push({
							fields: [field],
							text:
								id === undefined
									? texts.nobodyCalled(name, noun?.one ?? 'record')
									: texts.severalCalled(name, noun?.other ?? 'records', others.length + 1)
						});
				}
				const matched = [
					...new Set([...Object.keys(row.values), ...Object.keys(row.names), ...row.unread])
				];
				return { ...row, values: Object.fromEntries(values), lost, matched };
			});
			type Row = (typeof rows)[number];
			const keyed = yield* looks.byKey(
				person,
				rows.flatMap(({ id, values }) => (id === null ? (keyIn(by, values) ?? []) : []))
			);
			const strangers = rows.filter(
				({ id, values, lost, unread }) =>
					id === null && keyIn(by, values) === undefined && lost.length === 0 && unread.length === 0
			);
			const alike = yield* looks.alike(
				person,
				strangers.map(({ values }) => values)
			);
			const candidates = new Map(
				rows.map((row) => [
					row,
					{
						key: row.id === null ? (keyed.get(keyIn(by, row.values)) ?? []) : [],
						same: strangers.includes(row) ? alike(row.values) : undefined
					}
				])
			);
			const held = yield* looks.statesOf(
				[...candidates].flatMap(([{ id, own }, { key, same }]) =>
					[id ?? own, ...key, same ?? []].flat()
				)
			);
			const isMet = (id: string) => looks.isSeen(person, held.get(id));
			const meet = (row: Row): Pick<ImportChecked, 'met' | 'how'> => {
				if (row.id !== null)
					return isMet(row.id) ? { met: [row.id], how: 'id' } : { met: [], how: null };
				const { key = [], same } = candidates.get(row) ?? {};
				const met = key.filter(isMet);
				if (met.length > 0) return { met, how: 'key' };
				if (isMet(row.own)) return { met: [row.own], how: 'file' };
				return same !== undefined && !held.has(row.own) && isMet(same)
					? { met: [same], how: 'values' }
					: { met: [], how: null };
			};
			const meetings = rows.map((row) => ({ row, ...meet(row) }));
			const stored = storedAmong(
				meetings.map(({ met: [id = '', ...others] }) => (others.length === 0 ? held.get(id) : null))
			);
			const seen = new Map(
				(yield* reader.rowsOf(person, stored)).map((row) => [row.record.id, row])
			);
			const answers = new Map<string, unknown>();
			const stateOf = Effect.fnUntraced(function* (aggregate: unknown, id: string) {
				if (aggregate === listed.origin.aggregate && held.has(id)) return held.get(id);
				const { aggregateName } = aggregate as { readonly aggregateName: string };
				if (aggregate === listed.origin.aggregate && rows.some((row) => (row.id ?? row.own) === id))
					return null;
				const key = `${aggregateName}/${id}`;
				if (answers.has(key)) return answers.get(key);
				const state = yield* hosts.get(aggregate)?.get(id) ?? Effect.succeed(null);
				answers.set(key, state);
				return state;
			});
			const mayChange = mayImport(setup.holds, person, importing, 'change');
			const { derives, unique = [] } = useIn(listed.origin.sighted.schema);
			const copies = Object.keys(derives);
			const alone = unique.flatMap((each) => each.fields);
			const madeOnSave = alone.filter((field) =>
				isMadeAtEachCall(listed.origin.sighted.schema.fields[field] ?? Schema.Never)
			);

			const answerOf = Effect.fnUntraced(function* ({ row, met, how }: (typeof meetings)[number]) {
				const { line, values, lost, matched, unread } = row;
				const fresh = { ...freshOf(row), met: met.slice(0, MOST_ROWS) };
				if (met.length > 1)
					return {
						...fresh,
						how,
						...told(texts.severalWith(keyIn(by, values), met.length))
					} satisfies ImportChecked;
				let made: AnyRecord | undefined;
				const isShown = (field: string) =>
					!made || !withheldFrom(listed.origin.sighted, person, made).includes(field);
				const refused = Effect.fnUntraced(function* (
					given: Parameters<typeof texts.commandFor>[0],
					lost: Refusals,
					[closed]: readonly string[] = []
				) {
					const built = builtFrom(given, today?.record);
					const isKnown = (at: readonly string[]) =>
						at.length > 0 &&
						at.every(
							(field) => unread.includes(field) || lost.some(({ fields }) => fields.includes(field))
						);
					if (Result.isFailure(built)) {
						const found = [...lost, ...built.failure.filter(({ fields }) => !isKnown(fields))];
						if (found.length > 0) return found;
					}
					if (closed !== undefined) return [texts.closed(closed)];
					if (Result.isFailure(built)) return lost;
					const unfit = [...lost, ...(yield* secretsUnfit(given.values))];
					if (unfit.length > 0) return unfit;
					const { rejection, record } = yield* refusalOf(person, built.success, stateOf);
					made = record;
					return rejection ? texts.refusalsOf(rejection) : [];
				});
				const [id] = met;
				const today = id === undefined ? undefined : seen.get(id);
				if (id === undefined || !today) {
					const given = { id: row.id ?? row.own, revision: null, values };
					const refusals = yield* refused(given, lost);
					return {
						...fresh,
						id: given.id,
						values,
						followed: Struct.pick((made ?? {}) as ImportRow['values'], copies.filter(isShown)),
						unique: Struct.pick(
							(made ?? {}) as ImportRow['values'],
							alone.filter(
								(field) => isShown(field) && (field in values || !madeOnSave.includes(field))
							)
						),
						...told(refusals)
					} satisfies ImportChecked;
				}
				const { record, withheld, locked, labels } = today;
				const shown = matched.filter((field) => !withheld.includes(field));
				const revision = Number(record['revision']);
				const isUntouched = (field: string) =>
					row.names[field] !== undefined &&
					(labels as Readonly<Record<string, string>>)[field] === row.names[field];
				const isEqual = (field: string, value: unknown) => {
					const change = texts.listChange(field, value, record);
					if (change) return change.added.length + change.removed.length === 0;
					if (!(value instanceof Object)) return Equal.equals(value, record[field]);
					if (textsOf(fields[field]).length === 0 && !fits(field, value)) return false;
					const given = spread(fields, { [field]: value });
					const held = spread(fields, { [field]: record[field] });
					return Equal.equals(given, Struct.pick(held, Object.keys(given)));
				};
				const changes = Object.fromEntries(
					Object.entries(values).filter(
						([field, value]) =>
							shown.includes(field) && !isUntouched(field) && !isEqual(field, value)
					)
				);
				const sighted = listed.origin.sighted.schema;
				const heldAt = (field: string) =>
					((isUntouched(field) ? record : values) as ImportRow['values'])[field];
				const alongside = Object.fromEntries([
					...Object.entries(offersIn(sighted)).flatMap(([field, { follows = [] }]) => {
						const value = heldAt(field);
						const isNamed = value && shown.includes(field);
						return isNamed && follows.some((each) => each in changes) ? [[field, value]] : [];
					}),
					...Object.keys(useIn(sighted).when)
						.filter(
							(field) =>
								shown.includes(field) &&
								!locked.includes(field) &&
								!(field in changes) &&
								!isUnusedValue(sighted, field, record[field]) &&
								leadingTo(sighted, field, Object.keys(changes)).length > 0
						)
						.flatMap((field) => {
							const value = heldAt(field);
							return value === undefined ? [] : [[field, value]];
						})
				]);
				const stillLost = lost.filter(({ fields: [field = ''] }) => !isUntouched(field));
				const closed = matched.filter((field) => withheld.includes(field));
				const isWanted =
					closed.length > 0 || (mayChange && Object.keys(changes).length + stillLost.length > 0);
				const refusals = isWanted
					? yield* refused(
							{
								id,
								revision,
								values: { ...alongside, ...changes, ...Struct.pick(values, closed) }
							},
							stillLost,
							closed
						)
					: [];
				const after: Readonly<Record<string, unknown>> =
					made ?? passedIn(sighted, { ...record, ...changes }, record).finished;
				const unused = unusedIn(sighted, after);
				const followed = [...Object.keys(useIn(sighted).when), ...copies].filter(
					(field) =>
						!withheld.includes(field) &&
						isShown(field) &&
						(!(field in changes) || unused.has(field)) &&
						!Equal.equals(after[field], record[field])
				);
				return {
					line,
					id,
					revision,
					met,
					how,
					values: { ...alongside, ...changes },
					record: Struct.pick(record as ImportRow['values'], [...shown, ...followed]),
					labels: Struct.pick(labels as Record<string, string>, [...shown, ...followed]),
					followed: Struct.pick(after as ImportRow['values'], followed),
					unique: Struct.pick(
						after as ImportRow['values'],
						alone.filter((field) => !withheld.includes(field) && isShown(field))
					),
					archived: record['archived'] === true,
					...told(refusals)
				} satisfies ImportChecked;
			});
			const answer = Effect.fnUntraced(function* (meeting: (typeof meetings)[number]) {
				const said = yield* Effect.exit(answerOf(meeting));
				if (Exit.isSuccess(said)) return said.value;
				yield* looks.statesOf([meeting.row.own]);
				const { line } = meeting.row;
				yield* Effect.logError(`The server could not read the row in line ${line}`, said.cause);
				const refusals = [{ fields: [], text: texts.unread.text }];
				return { ...freshOf(meeting.row), ...told(refusals) } satisfies ImportChecked;
			});
			return yield* Effect.forEach(meetings, answer, { concurrency: 10 });
		});

		const check = Effect.fnUntraced(function* (person: Person, asked: readonly ImportAsked[]) {
			const unfit = asked.map(unfitIn);
			const fit = yield* checkFit(
				person,
				asked.filter((_, at) => unfit[at]?.length === 0)
			);
			const answers = fit.values();
			return asked.flatMap((row, at): readonly ImportChecked[] => {
				const refusals = unfit[at] ?? [];
				if (refusals.length > 0) return [{ ...freshOf(row), ...told(refusals) }];
				const { value } = answers.next();
				return value ? [value] : [];
			});
		});

		return {
			listed,
			importing,
			texts,
			list: yield* listed.rows.Progress as Context.Key<never, Progress>,
			rightsFor: rightsOfRun,
			begin,
			claimOf: contested.length > 0 ? claimOf : undefined,
			settledBy,
			check
		};
	});
export type Importer = Effect.Success<ReturnType<typeof importerOf>>;

const PAGE = 500;

export const importsLive = (
	setup: Setup<never, never>,
	{ PilasterRun }: Runs,
	{ PilasterImportCheck, PilasterImportLeft }: ImportParts,
	imports: readonly Importing[]
) => {
	imports.forEach(checkImport);
	const asking = setup.person as unknown as Context.Key<never, Person>;
	const importers = Effect.forEach(imports, (importing) => importerOf(setup, importing));
	const importerFor = (
		among: readonly Importer[],
		person: Person,
		{ resource, existing }: { readonly resource: string } & Pick<ImportInput, 'existing'>
	) =>
		among.find(
			({ listed, importing }) =>
				listed.resourceName === resource && mayImport(setup.holds, person, importing, existing)
		);
	const checking = Effect.gen(function* () {
		const among = yield* importers;
		return Effect.fn(function* ({
			of,
			rows
		}: {
			readonly of: string;
			readonly rows: readonly ImportAsked[];
		}) {
			const person = yield* asking;
			const importer = importerFor(among, person, { resource: of, existing: 'leaveOut' });
			return importer ? yield* importer.check(person, rows) : yield* new PilasterImportRefused();
		});
	});
	const leaving = Effect.gen(function* () {
		const among = yield* importers;
		const runs = yield* hostOf(PilasterRun);
		const rows = yield* openRunRows;
		return Effect.fn(function* ({
			id,
			after
		}: {
			readonly id: string;
			readonly after: number | null;
		}) {
			const person = yield* asking;
			const run = knownRun((yield* runs.get(id)) as never);
			if (run?.by.id !== person.id || run.action !== IMPORT) return yield* new PilasterRunMissing();
			const importer = importerFor(among, person, {
				resource: run.resource,
				existing: existingIn(run)
			});
			if (!importer) return yield* new PilasterImportRefused();
			const { columns } = yield* Effect.orDie(Schema.decodeUnknownEffect(ImportInput)(run.input));
			const found = (yield* rows.ended(id)) ? yield* rows.stray(id, after ?? -1, PAGE + 1) : [];
			const { texts } = importer;
			return {
				columns,
				rows: found.slice(0, PAGE).map(({ line, cells, outcome, reason }) => ({
					line,
					cells: JSON.parse(cells) as readonly string[],
					reason: (saidIn(reason) ?? (outcome === null ? texts.ended : texts.unread)).text
				})),
				next: found.length > PAGE ? (found[PAGE - 1]?.at ?? null) : null
			} satisfies ImportLeft;
		});
	});
	return Layer.mergeAll(
		implement(PilasterImportCheck, checking),
		implement(PilasterImportLeft, leaving)
	);
};
