import type { AnyDefinition } from '@alchemy.run/domain/Decision';
import type { Progress } from '@alchemy.run/domain/Projection';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	refuse,
	spread,
	type ImportAsked,
	type ImportChecked,
	type ImportLeft,
	type AnyAction,
	type Right
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Read } from './deciding.ts';
import { checkImport } from './import-checks.ts';
import { mayImport, rightsFor } from './import-deciding.ts';
import { keyIn, looksOf } from './import-looks.ts';
import { hostOf } from './import-receiving.ts';
import { importTextsOf, saidIn, saying, type Built, type Refusals } from './import-texts.ts';
import {
	ImportInput,
	PilasterImportRefused,
	type Importing,
	type ImportParts,
	type ImportRow
} from './import.ts';
import { decisionOn } from './origin.ts';
import { readerOf, type Person } from './reader.ts';
import type { OpenLine, Settled } from './run-rows.ts';
import { IMPORT, knownRun, PilasterRunMissing, type KnownRun, type Runs } from './run.ts';
import { withStanding } from './standing.ts';
import { openRunRows } from './store.ts';

type Rejected = { readonly _tag: string };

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

export const importerOf = (
	setup: Pick<Setup<never, never>, 'holds'> & { readonly person: unknown },
	importing: Importing
) =>
	Effect.gen(function* () {
		const { listed, log, by, create, update } = importing;
		const asking = setup.person as Context.Key<never, Person>;
		const looks = yield* looksOf(setup, importing);
		const reader = yield* readerOf(setup, listed, log);
		const texts = importTextsOf(importing);
		const [creates, updates] = [senderIn(importing, create), senderIn(importing, update)];
		const sends = {
			create: yield* creates as unknown as Context.Key<never, Sender>,
			update: yield* updates as unknown as Context.Key<never, Sender>
		};
		const { fields } = looks.sighted.schema;

		const refusedBy = (refusals: Refusals): Settled => ({
			outcome: 'refused',
			reason: saying({ text: texts.sentenceOf(refusals) })
		});

		const inputIn = (run: KnownRun) => Schema.decodeUnknownOption(ImportInput)(run.input);

		const rightsOfRun = (run: KnownRun): readonly Right[] =>
			rightsFor(importing, Option.getOrNull(inputIn(run))?.existing ?? 'change');

		const begin = Effect.fnUntraced(function* (person: Person, lines: readonly OpenLine[]) {
			const read = lines.map((line) => ({
				...line,
				values: JSON.parse(line.input) as ImportRow['values']
			}));
			const keys = read.flatMap(({ revision, values }) =>
				revision === null ? (keyIn(by, values) ?? []) : []
			);
			const found = yield* looks.byKey(person, keys);
			return new Map(
				read.map((line) => {
					const met =
						line.revision === null
							? (found.get(keyIn(by, line.values)) ?? []).filter((id) => id !== line.id)
							: [];
					if (met.length > 0) {
						const settled: Settled =
							met.length === 1
								? { outcome: 'notNow', reason: saying(texts.there) }
								: refusedBy(texts.severalWith(keyIn(by, line.values), met.length));
						return [line.id, Result.fail({ ...settled, met })] as const;
					}
					const made = texts.commandFor(line);
					return [
						line.id,
						Result.isFailure(made)
							? Result.fail({ ...refusedBy(made.failure), met })
							: Result.succeed({
									...made.success,
									sending: made.success.action === create ? sends.create : sends.update
								})
					] as const;
				})
			);
		});

		const settledBy = Effect.fnUntraced(function* (
			{ id }: Pick<OpenLine, 'id'>,
			failure: Rejected,
			person: Person
		) {
			const known = [...create.command.rejects, ...update.command.rejects];
			if (!known.some((rejection) => Schema.is(rejection)(failure))) {
				yield* Effect.logError(`An import ended with an unknown failure`, failure);
				return { outcome: 'failed', reason: null } as const;
			}
			if (failure._tag === 'RecordMissing')
				return { outcome: 'gone', reason: saying(texts.gone) } as const;
			if (failure._tag === 'RecordExists') {
				const states = yield* looks.statesOf([id]);
				if (looks.isSeen(person, states.get(id)))
					return { outcome: 'notNow', reason: saying(texts.there) } as const;
			}
			return refusedBy(texts.refusalsOf(failure));
		});

		const definitions = { create: creates.definition, update: updates.definition };
		const read = new Set(Object.values(definitions).flatMap(({ reads }) => Object.values(reads)));
		const hosts = new Map(
			yield* Effect.forEach(read, (aggregate) =>
				Effect.map(hostOf(aggregate), (host) => [aggregate as unknown, host] as const)
			)
		);

		const refusalOf = Effect.fnUntraced(function* (
			person: Person,
			{ action, command }: Built,
			stateOf: (aggregate: unknown, id: string) => Effect.Effect<unknown>
		) {
			const { reads, keyOf, decide }: AnyDefinition =
				definitions[action === create ? 'create' : 'update'];
			const readAt = (name: string) => (id: string) =>
				Effect.map(stateOf(reads[name], id), (state): Read => ({
					id,
					state,
					record: (event) => event
				}));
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
			const said = yield* (decided as Effect.Effect<unknown, Rejected>).pipe(
				withStanding(action.command, person, command),
				Effect.provideService(asking, person),
				Effect.result
			);
			return Result.isFailure(said) ? said.failure : null;
		});

		const check = Effect.fnUntraced(function* (person: Person, asked: readonly ImportAsked[]) {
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
			const states = yield* looks.statesOf(rows.map(({ id, own }) => id ?? own));
			const keyed = yield* looks.byKey(
				person,
				rows.flatMap(({ id, values }) => (id === null ? (keyIn(by, values) ?? []) : []))
			);
			const isWhole = ({ lost, unread }: (typeof rows)[number]) =>
				lost.length === 0 && unread.length === 0;
			const strangers = rows.filter(
				(row) =>
					row.id === null &&
					keyIn(by, row.values) === undefined &&
					!states.has(row.own) &&
					isWhole(row)
			);
			const alike = yield* looks.alike(
				person,
				strangers.map(({ values }) => values)
			);
			const meet = (row: (typeof rows)[number]): Pick<ImportChecked, 'met' | 'how'> => {
				const isMet = (id: string) => looks.isSeen(person, states.get(id));
				if (row.id !== null)
					return isMet(row.id) ? { met: [row.id], how: 'id' } : { met: [], how: null };
				const met = keyed.get(keyIn(by, row.values));
				if (met) return { met, how: 'key' };
				if (isMet(row.own)) return { met: [row.own], how: 'file' };
				const same = strangers.includes(row) ? alike(row.values) : undefined;
				return same === undefined ? { met: [], how: null } : { met: [same], how: 'values' };
			};
			const meetings = rows.map((row) => ({ row, ...meet(row) }));
			const single = meetings.flatMap(({ met }) => (met.length === 1 ? met : []));
			const others = yield* looks.statesOf(single.filter((id) => !states.has(id)));
			const held = new Map([...states, ...others]);
			const known = new Map(
				(yield* Effect.orDie(reader.known(person, { ids: single }))).map((row) => [
					row.record.id,
					row
				])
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

			const answerOf = Effect.fnUntraced(function* ({ row, met, how }: (typeof meetings)[number]) {
				const { line, values, lost, matched, unread } = row;
				const told = (refusals: Refusals) => ({
					refusals,
					reason: refusals.length === 0 ? null : texts.sentenceOf(refusals)
				});
				const fresh = { line, revision: null, met, record: null, labels: {}, archived: false };
				if (met.length > 1)
					return {
						...fresh,
						how,
						id: row.own,
						values: {},
						...told(texts.severalWith(keyIn(by, values), met.length))
					} satisfies ImportChecked;
				const refused = Effect.fnUntraced(function* (
					given: Parameters<typeof texts.commandFor>[0],
					lost: Refusals,
					[closed]: readonly string[] = []
				) {
					const made = texts.commandFor(given);
					const isKnown = (at: readonly string[]) =>
						at.length > 0 &&
						at.every(
							(field) => unread.includes(field) || lost.some(({ fields }) => fields.includes(field))
						);
					if (Result.isFailure(made)) {
						const found = [...lost, ...made.failure.filter(({ fields }) => !isKnown(fields))];
						if (found.length > 0) return found;
					}
					if (closed !== undefined) return [texts.closed(closed)];
					if (lost.length > 0 || Result.isFailure(made)) return lost;
					const rejection = yield* refusalOf(person, made.success, stateOf);
					return rejection ? texts.refusalsOf(rejection) : [];
				});
				const [id] = met;
				const stored = id === undefined ? null : listed.origin.storedIn(held.get(id));
				if (id === undefined || !stored) {
					const given = { id: row.id ?? row.own, revision: null, values };
					return {
						...fresh,
						how: null,
						id: given.id,
						values,
						...told(yield* refused(given, lost))
					} satisfies ImportChecked;
				}
				const hidden = looks.hiddenIn(person, stored);
				const shown = matched.filter((field) => !hidden.includes(field));
				const today = Struct.pick(stored as ImportRow['values'], shown);
				const revision = Number(stored['revision']);
				const { labels = {} } = known.get(id) ?? {};
				const isUntouched = (field: string) =>
					row.names[field] !== undefined &&
					(labels as Readonly<Record<string, string>>)[field] === row.names[field];
				const isEqual = (field: string, value: unknown) => {
					if (!(value instanceof Object)) return Equal.equals(value, stored[field]);
					const given = spread(fields, { [field]: value });
					const held = spread(fields, { [field]: stored[field] });
					return Equal.equals(given, Struct.pick(held, Object.keys(given)));
				};
				const changes = Object.fromEntries(
					Object.entries(values).filter(
						([field, value]) =>
							shown.includes(field) && !isUntouched(field) && !isEqual(field, value)
					)
				);
				const stillLost = lost.filter(({ fields: [field = ''] }) => !isUntouched(field));
				const closed = matched.filter((field) => hidden.includes(field));
				const isWanted =
					closed.length > 0 || (mayChange && Object.keys(changes).length + stillLost.length > 0);
				const refusals = isWanted
					? yield* refused(
							{ id, revision, values: { ...changes, ...Struct.pick(values, closed) } },
							stillLost,
							closed
						)
					: [];
				return {
					line,
					id,
					revision,
					met,
					how,
					values: changes,
					record: today,
					labels: Struct.pick(labels as Record<string, string>, shown),
					archived: stored['archived'] === true,
					...told(refusals)
				} satisfies ImportChecked;
			});
			return yield* Effect.forEach(meetings, answerOf, { concurrency: 10 });
		});

		return {
			listed,
			importing,
			texts,
			list: yield* listed.rows.Progress as Context.Key<never, Progress>,
			rightsFor: rightsOfRun,
			begin,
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
	const importerFor = (among: readonly Importer[], resource: string, person: Person) =>
		among.find(
			({ listed, importing }) =>
				listed.resourceName === resource && mayImport(setup.holds, person, importing)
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
			const importer = importerFor(among, of, person);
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
			const importer = importerFor(among, run.resource, person);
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
	const implement = (declared: unknown, build: unknown) =>
		(declared as { readonly toLayer: (build: unknown) => Layer.Layer<never> }).toLayer(build);
	return Layer.mergeAll(
		implement(PilasterImportCheck, checking),
		implement(PilasterImportLeft, leaving)
	);
};
