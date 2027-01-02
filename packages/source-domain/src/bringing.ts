import * as Domain from '@alchemy.run/domain';
import type { ImportOutOfOrder, UnexpectedVersion } from '@alchemy.run/domain/Aggregate';
import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import {
	differencesIn,
	fileFieldsOf,
	filesIn,
	passedIn,
	holdsReferences,
	isMadeAtEachCall,
	pathsAt,
	readIssues,
	referredIn,
	relationsOf,
	secretsIn,
	unfitIn,
	useIn,
	useProblemsIn,
	type RecordChecks,
	type RecordSchema,
	type Relation,
	type SecretOf
} from '#repo/core/internal';
import type { Held } from './deciding.ts';
import { deletedIn } from './deletion.ts';
import { unfitFile, unfitSmall } from './files/filing.ts';
import { FileStore, folderOf, isKey, SMALL_TYPE, smallOf } from './files/store.ts';
import { inputsOf, unsentIn, type Actor, type Inputs } from './flat.ts';
import { isUsableId } from './import.ts';
import type { Bringing } from './link.ts';
import type { Ordering } from './ordering.ts';
import { chosenFrom, type Listed } from './origin.ts';
import { DIGITS, placeAt, TIME } from './places.ts';
import type { RecordUnfit } from './refusals.ts';
import { withTexts } from './secrets.ts';
import { hostOf } from './standing-of.ts';
import { PilasterTaken, PilasterValueTaken, printsIn, type Sole, type Taken } from './taken.ts';

export interface Problem {
	readonly fields: readonly string[];
	readonly text: string;
}

export interface LeftRow {
	readonly of: string;
	readonly id: string;
	readonly problems: readonly Problem[];
}

export interface DifferentRow {
	readonly of: string;
	readonly id: string;
	readonly fields: readonly string[];
}

interface Wanted {
	readonly key: string;
	readonly problem: Problem;
}

interface Waiting {
	readonly of: string;
	readonly id: string;
	readonly row: Row;
	readonly record: Recorded;
	readonly wanted: readonly Wanted[];
	readonly write: Effect.Effect<'written' | 'there' | Problem>;
}

type Claim = Omit<Taken, 'turn'>;

interface Claimed {
	readonly turn: number;
	readonly former: Claim;
}

const keyOf = (of: string, id: string) => JSON.stringify([of, id]);

export class Moved {
	readonly brought: number;
	readonly left: readonly LeftRow[];
	readonly differs: readonly DifferentRow[];
	readonly #refused: readonly LeftRow[];
	readonly #waiting: readonly Waiting[];

	constructor(
		brought = 0,
		refused: readonly LeftRow[] = [],
		waiting: readonly Waiting[] = [],
		differs: readonly DifferentRow[] = []
	) {
		this.brought = brought;
		this.differs = differs;
		this.left = [
			...refused,
			...waiting.map(({ of, id, wanted }) => ({
				of,
				id,
				problems: wanted.map(({ problem }) => problem)
			}))
		];
		this.#refused = refused;
		this.#waiting = waiting;
	}

	static partsOf(moved: Moved) {
		return { refused: moved.#refused, waiting: moved.#waiting };
	}
}

export interface BringingRows extends Bringing {
	readonly before?: Moved | undefined;
}

type Given<S extends RecordSchema, Values = Schema.Struct<Inputs<S>>['Type']> = [
	SecretOf<S>
] extends [never]
	? Values
	: {
			readonly [F in keyof Values]: F extends SecretOf<S>
				? string | Extract<Values[F], null | undefined>
				: Values[F];
		};

export type BroughtRow<S extends RecordSchema, Archives extends boolean, Orders> = Given<S> & {
	readonly id: S['Type']['id'];
	readonly createdAt: number;
	readonly changedAt?: number | null | undefined;
} & (Archives extends false ? unknown : { readonly archivedAt?: number | null | undefined }) &
	([Orders] extends [never] ? unknown : { readonly listPlace: number });

type Values = Readonly<Record<string, unknown>>;
type Recorded = Held['record'];
type Row = Values & {
	readonly id: string;
	readonly createdAt: number;
	readonly changedAt?: number | null;
	readonly archivedAt?: number | null;
	readonly listPlace?: number;
};
type EventClass = new (fields: object) => object;

interface Hosted {
	readonly get: (id: string) => Effect.Effect<unknown>;
	readonly import: (
		id: string,
		events: readonly object[],
		options: { readonly commandId: string; readonly expectedVersion: number }
	) => Effect.Effect<unknown, UnexpectedVersion | ImportOutOfOrder>;
}
type Host = Context.Key<never, Hosted>;

interface Rules {
	readonly name: string;
	readonly aggregate: Host;
	readonly schema: RecordSchema;
	readonly stored: RecordSchema;
	readonly shown: RecordSchema;
	readonly checks: RecordChecks;
	readonly checkLength: (record: Values) => Effect.Effect<void, RecordUnfit>;
	readonly archives: boolean;
	readonly ordering: Ordering | undefined;
	readonly unique: readonly Sole[];
	readonly events: Readonly<Record<'Created' | 'Updated' | 'Archived', unknown>>;
}

const AT_ONCE = { concurrency: 8 } as const;
const HELD_FOR = 3_600_000;
const LEAST_LEFT = 300_000;
const PATIENCE = 60_000;
const MOST_PLACES = DIGITS.length ** TIME;
const TIMES = ['createdAt', 'changedAt', 'archivedAt'] as const;
const LATE = 'This time lies ahead of the clock of the server.';
const FILLING = 'The list is still being filled. Start the script again in a few minutes.';

const thrownIn = (defect: unknown) =>
	defect instanceof Error && Cause.isCause(defect.cause) ? Cause.squash(defect.cause) : defect;
const BROKEN = 'A check of the schema broke';
const TEXT = Domain.Sealed(Schema.String);
const isGiven = (value: unknown) => value !== undefined && value !== null;
const at = (field: string, text: string): Problem => ({ fields: [field], text });

const timesIn = (row: Row, archives: boolean, now: number) => {
	const given = TIMES.filter((field) => field === 'createdAt' || isGiven(row[field]));
	return given.flatMap((field, index): readonly Problem[] => {
		const time = row[field];
		if (field === 'archivedAt' && !archives) return [at(field, 'This aggregate has no archive.')];
		if (!Number.isSafeInteger(time) || Number(time) < 0)
			return [at(field, 'Give a time as a whole number of milliseconds since 1970.')];
		const former = given[index - 1];
		if (former && Number(time) < Number(row[former]))
			return [at(field, `This time lies before ${former}.`)];
		return Number(time) > now ? [at(field, LATE)] : [];
	});
};

const placesIn = ({ listPlace }: Row): readonly Problem[] =>
	Number.isSafeInteger(listPlace) && Number(listPlace) >= 0 && Number(listPlace) < MOST_PLACES
		? []
		: [at('listPlace', 'Give the place in the order as a whole number from 0.')];

export const bringWith = ({
	name,
	aggregate,
	schema,
	stored,
	shown,
	checks,
	checkLength,
	archives,
	ordering,
	unique,
	events: { Created, Updated, Archived }
}: Rules) => {
	const inputs = Schema.Struct({
		id: schema.fields['id'] ?? Schema.String,
		...withTexts(inputsOf(name, schema, { when: useIn(shown).when, derives: {} }), name)
	});
	const decode = Schema.decodeUnknownEffect(Schema.toType(inputs) as Schema.Codec<Values>);
	const own = new Set<string>([...TIMES, ...(ordering ? ['listPlace'] : [])]);
	const lists = Object.keys(schema.fields).filter((field) =>
		holdsReferences(schema.fields[field] ?? Schema.Never)
	);
	const secrets = secretsIn(schema.fields);
	const setups = new Map(fileFieldsOf(schema.fields));
	const comparedWith = (row: Row) =>
		Object.fromEntries(
			Object.entries(schema.fields).filter(
				([field, each]) =>
					field !== 'id' &&
					!secrets.includes(field) &&
					(row[field] !== undefined || !isMadeAtEachCall(each))
			)
		);
	let targets: ReadonlyArray<Relation & { readonly target: Listed }> | undefined;
	const relations = () =>
		(targets ??= relationsOf(schema).map((relation) => ({
			...relation,
			target: chosenFrom(relation.relation(), `The field ${relation.field} of ${name}`)
		})));

	const subjectOf = (id: string) => `${name}/${id}`;
	const textsIn = (values: Values) =>
		secrets.flatMap((field) => {
			const text = values[field];
			return typeof text === 'string' ? [[field, text] as const] : [];
		});
	const vault = Effect.flatMap(
		Effect.serviceOption(Domain.Vault),
		Option.match({
			onNone: () => Effect.die(`${name} holds secrets. Provide Domain.Vault`),
			onSome: Effect.succeed
		})
	);
	const sealed = Effect.fnUntraced(function* (row: Row, record: Recorded) {
		const texts = textsIn(row);
		if (texts.length === 0) return record;
		const { seal } = yield* vault;
		const boxes = yield* Effect.forEach(texts, ([field, text]) =>
			Effect.map(seal(TEXT, subjectOf(record.id), text), (box) => [field, box] as const)
		);
		return { ...record, ...Object.fromEntries(boxes) };
	}, Effect.orDie);
	const textsOf = Effect.fnUntraced(function* (record: Recorded) {
		const boxes = secrets.flatMap((field) => (record[field] ? [[field, record[field]]] : []));
		if (boxes.length === 0) return {};
		const { open } = yield* vault;
		const texts = yield* Effect.forEach(boxes, ([field, box]) =>
			Effect.map(
				Effect.option(open(TEXT, box as never)),
				(text) => [field, Option.getOrElse(Option.flatten(text), () => '')] as const
			)
		);
		return Object.fromEntries(texts) as Values;
	});

	const valuesIn = (row: Row) =>
		Object.fromEntries(
			Object.entries(row).filter(([field, value]) => !own.has(field) && value !== undefined)
		);

	const askedIn = (values: Values): Recorded => ({
		...unsentIn(schema, useIn(shown).when),
		...values,
		...Object.fromEntries(
			lists.flatMap((field) =>
				Array.isArray(values[field]) ? [[field, [...new Set(values[field])]]] : []
			)
		),
		...Object.fromEntries(
			textsIn(values).map(([field]) => [
				field,
				{ subject: subjectOf(String(values['id'])), box: '' }
			])
		),
		id: String(values['id']),
		revision: 1,
		archived: false
	});

	const misfits = (values: Values) => {
		const strays = Object.keys(values)
			.filter((field) => !Object.hasOwn(inputs.fields, field))
			.map((field) => at(field, `${name} has no such field.`));
		return decode(values, { errors: 'all' }).pipe(
			Effect.as<readonly Problem[]>(strays),
			Effect.catch(({ issue }) => {
				const found = readIssues(issue).issues.map(({ path = [], message }): Problem => {
					const steps = path.map((step) => String(typeof step === 'object' ? step.key : step));
					const [field = ''] = steps;
					const text =
						(!secrets.includes(field) && message) ||
						(field in values ? 'This value does not fit the field.' : 'This value is missing.');
					const fields = pathsAt(inputs.fields, steps, values);
					return { fields: fields.length > 0 ? fields : [field], text };
				});
				return Effect.succeed([...strays, ...found]);
			})
		);
	};

	const unfit = (values: Values, asked: Recorded, record: Recorded) =>
		Effect.gen(function* () {
			const wrong = yield* misfits(values);
			if (wrong.length > 0) return wrong;
			const used = useProblemsIn(shown, asked, null, Object.keys(values));
			const found = Object.values(record).includes(undefined)
				? used
				: [...used, ...unfitIn({ fields: stored.fields, filters: checks.filters }, record)];
			yield* checkLength(record);
			return found.map(({ at, text }): Problem => ({ fields: at, text }));
		}).pipe(
			Effect.catch(({ problems }) =>
				Effect.succeed(problems.map(({ fields, text }): Problem => ({ fields, text: text ?? '' })))
			),
			Effect.catchDefect((defect) =>
				Effect.succeed([
					{
						fields: [],
						text: secrets.length > 0 ? BROKEN : `${BROKEN}: ${String(thrownIn(defect))}`
					}
				])
			)
		);

	const strayFiles = Effect.fnUntraced(function* (record: Recorded) {
		const named = filesIn(schema.fields, record);
		if (named.length === 0) return [];
		const store = yield* Effect.serviceOption(FileStore);
		if (store._tag === 'None') return yield* Effect.die(`${name} holds files. Provide FileStore`);
		const headOf = (key: string) =>
			isKey(key) ? Effect.orDie(store.value.head(key)) : Effect.succeed(null);
		const folder = `${folderOf(name, record.id)}/`;
		const found = yield* Effect.forEach(named, ({ field, file }) =>
			Effect.gen(function* () {
				const { key, type, size } = file;
				const setup = setups.get(field);
				const text = setup && unfitFile(setup, { type, size });
				if (text !== undefined) return [at(field, text)];
				if (!key.startsWith(folder))
					return [at(field, `The key of this file has to begin with ${folder}`)];
				const held = yield* headOf(key);
				if (!held) return [at(field, `The storage has no file ${key}.`)];
				if (held.type !== type || held.size !== size)
					return [at(field, `The storage has ${key} as ${held.type} with ${held.size} bytes.`)];
				if (!setup?.small) return [];
				const small = yield* headOf(smallOf(key));
				if (small?.type !== SMALL_TYPE)
					return [at(field, `The storage has no small ${SMALL_TYPE} at ${smallOf(key)}.`)];
				const tooLarge = unfitSmall(small.size);
				return tooLarge === undefined ? [] : [at(field, tooLarge)];
			})
		);
		return found.flat();
	});

	const wantedBy = (record: Recorded) =>
		relations().flatMap((relation) =>
			referredIn(relation, record[relation.input]).map(({ path, id }) => ({
				path,
				id,
				target: relation.target,
				key: keyOf(relation.target.origin.aggregate.aggregateName, id)
			}))
		);

	const eventsOf = (row: Row, record: Recorded, by: Actor) => {
		const { createdAt, changedAt, archivedAt, listPlace } = row;
		const steps: Array<{ readonly event: object; readonly at: DateTime.Utc }> = [];
		const add = (Event: unknown, time: number, fields: object) =>
			steps.push({
				event: new (Event as EventClass)({ by, ...fields }),
				at: DateTime.makeUnsafe(time)
			});
		let revision = 1;
		add(Created, createdAt, { record });
		if (ordering)
			add(ordering.Reordered, createdAt, { record, place: placeAt(listPlace ?? 0, record.id) });
		if (isGiven(changedAt) && changedAt !== createdAt)
			add(Updated, Number(changedAt), { record: { ...record, revision: (revision += 1) } });
		if (isGiven(archivedAt))
			add(Archived, Number(archivedAt), {
				record: { ...record, revision: revision + 1, archived: true }
			});
		return steps;
	};

	const SERVICES_MISSING = `${name} has unique values, and bring asks its other records for them. Build the server with resources.guards, and give its services to bring`;

	const isHeld = (state: unknown): state is Held =>
		typeof state === 'object' && state !== null && 'record' in state;

	const valueIn = ({ fields }: Sole) => (fields.length === 1 ? 'value' : 'values');
	const takenText = (id: string, unique: Sole) =>
		`${name} ${id} has ${unique.fields.length === 1 ? 'this' : 'these'} ${valueIn(unique)}, and no two may have the same.`;

	const write = Effect.fnUntraced(function* (
		place: string,
		turn: number,
		claim: Claim,
		commandId: string
	) {
		const taken = (yield* hostOf(PilasterTaken)) as unknown as Hosted;
		yield* taken.import(place, [new PilasterValueTaken(claim)], {
			commandId: `${commandId}/${crypto.randomUUID()}`,
			expectedVersion: turn
		});
	});

	const claim = (
		record: Recorded,
		commandId: string,
		claimed: Map<string, Claimed>
	): Effect.Effect<Problem | number> =>
		Effect.gen(function* () {
			const prints = printsIn(unique, record);
			if (prints.length === 0) return Infinity;
			const { seenBy } = yield* Effect.promise(() => import('./taken-live.ts'));
			const { withHandedPlaces } = yield* Effect.promise(() => import('./reader.ts'));
			const seen = yield* Effect.forEach(prints, (each) =>
				seenBy({
					...each,
					aggregate: () => aggregate as never,
					shown,
					record,
					patience: Effect.succeed(PATIENCE)
				})
			).pipe(withHandedPlaces(SERVICES_MISSING));
			const problems = seen.flatMap(({ unique, holder, coming, isFilling }): readonly Problem[] => {
				const { fields } = unique;
				const other = holder?.id ?? coming;
				if (other !== undefined) return [{ fields, text: takenText(other, unique) }];
				return isFilling ? [{ fields, text: FILLING }] : [];
			});
			const [problem] = problems;
			if (problem) return problem;
			const until = (yield* Clock.currentTimeMillis) + HELD_FOR;
			const { id, revision } = record;
			const places = new Map(seen.map((each) => [each.place, each]));
			for (const [place, { turn, beside, former }] of places) {
				const isFromSave = former.until === null && former.by.at(-1) === id;
				if (isFromSave) continue;
				const own = claimed.get(place);
				yield* write(place, turn, { by: [...beside, id], revision, until }, `${commandId}/${id}`);
				claimed.set(place, {
					turn: turn + 1,
					former: own?.turn === turn ? own.former : former
				});
			}
			return until;
		}).pipe(
			Effect.catchTags({
				UnexpectedVersion: () => claim(record, commandId, claimed),
				ImportOutOfOrder: Effect.die
			})
		);

	const giveBack = (claimed: Map<string, Claimed>, commandId: string) =>
		Effect.forEach(
			claimed,
			([place, { turn, former }]) =>
				write(place, turn, former, commandId).pipe(
					Effect.catchTags({
						UnexpectedVersion: () => Effect.void,
						ImportOutOfOrder: Effect.die
					})
				),
			{ discard: true }
		);

	const writeTo = (host: Hosted, row: Row, record: Recorded, by: Actor, commandId: string) => {
		const claimed = new Map<string, Claimed>();
		const from = (version: number): Waiting['write'] =>
			Effect.gen(function* () {
				const state = yield* host.get(record.id);
				if (deletedIn(state) || isHeld(state)) return 'there' as const;
				const until = yield* claim(record, commandId, claimed);
				if (typeof until === 'object') return until;
				const events = eventsOf(row, yield* sealed(row, record), by);
				if (until - (yield* Clock.currentTimeMillis) < LEAST_LEFT) return yield* from(version);
				yield* host.import(record.id, events, {
					commandId: `${commandId}/${record.id}`,
					expectedVersion: version
				});
				return 'written' as const;
			}).pipe(
				Effect.catchTags({
					UnexpectedVersion: ({ version }) => from(version),
					ImportOutOfOrder: ({ at: time, after }) =>
						Effect.succeed(
							at(
								'createdAt',
								DateTime.isLessThan(time, after)
									? 'This ID has a file already that is newer than this time.'
									: LATE
							)
						)
				})
			);
		return Effect.tap(from(0), (end) =>
			typeof end === 'object' ? giveBack(claimed, `${commandId}/${record.id}`) : Effect.void
		);
	};

	return (
		rows: readonly Row[],
		{ commandId, by = { id: '', name: 'Import' }, before = new Moved() }: BringingRows
	) =>
		Effect.gen(function* () {
			const host = yield* aggregate;
			const now = yield* Clock.currentTimeMillis;
			const known = new Map<string, 'there' | 'gone' | 'nowhere'>();
			const refused: LeftRow[] = [];
			const differs: DifferentRow[] = [];
			const fresh = new Map<string, { readonly row: Row; readonly record: Recorded }>();
			const leave = (id: unknown, problems: readonly Problem[]) =>
				void refused.push({ of: name, id: String(id), problems });

			const judged = yield* Effect.forEach(
				rows,
				Effect.fnUntraced(function* (row) {
					const values = valuesIn(row);
					const { id } = row;
					if (typeof id !== 'string' || !isUsableId(id))
						return { id, problems: [at('id', 'An ID is a text of 1 to 400 characters.')] };
					const state = yield* host.get(id);
					const asked = askedIn(values);
					const record = passedIn(shown, asked, null).finished as Recorded;
					if (deletedIn(state)) return { id, isDeleted: true };
					const problems = [
						...(yield* unfit(values, asked, record)),
						...timesIn(row, archives, now),
						...(ordering ? placesIn(row) : [])
					];
					if (isHeld(state)) return { id, row, record, problems, held: state.record };
					if (problems.length === 0) problems.push(...(yield* strayFiles(record)));
					return { id, row, record, problems };
				}),
				AT_ONCE
			);

			const compare = (
				id: string,
				former: Recorded,
				isAway: boolean,
				row: Row,
				record: Recorded,
				texts: Values
			) => {
				const fields = [
					...differencesIn(comparedWith(row), former, record).map(({ path }) => path),
					...secrets.filter((field) => (texts[field] ?? null) !== (row[field] ?? null)),
					...(archives && isAway !== isGiven(row.archivedAt) ? ['archivedAt'] : [])
				];
				if (fields.length > 0) differs.push({ of: name, id, fields });
			};
			const { refused: refusedBefore, waiting } = Moved.partsOf(before);
			const alike = new Map<string, string>();
			const former = new Map(waiting.map((each) => [keyOf(each.of, each.id), each]));
			for (const { id, row, record, problems = [], held, isDeleted } of judged) {
				if (isDeleted) {
					known.set(keyOf(name, id), 'gone');
					continue;
				}
				if (held && record) {
					known.set(keyOf(name, id), 'there');
					if (problems.length === 0)
						compare(id, held, held.archived === true, row, record, yield* textsOf(held));
					else differs.push({ of: name, id, fields: problems.flatMap(({ fields }) => fields) });
					continue;
				}
				const first = former.get(keyOf(name, id)) ?? fresh.get(id);
				if (problems.length > 0 || !record) leave(id, problems);
				else if (first)
					compare(id, first.record, isGiven(first.row.archivedAt), row, record, first.row);
				else {
					const prints = printsIn(unique, record).map(
						({ unique, print }) => [unique, `${unique.fields.join()} ${print}`] as const
					);
					const same = prints.flatMap(([unique, key]): readonly Problem[] => {
						const other = alike.get(key);
						if (other === undefined) return [];
						const text = `The row ${other} has the same ${valueIn(unique)}.`;
						return [{ fields: unique.fields, text }];
					});
					if (same.length > 0) leave(id, same);
					else {
						for (const [, key] of prints) alike.set(key, id);
						fresh.set(id, { row, record });
					}
				}
			}

			const wanted = new Map([...fresh].map(([id, { record }]) => [id, wantedBy(record)]));
			const coming = new Set([...[...fresh.keys()].map((id) => keyOf(name, id)), ...former.keys()]);
			const asked = new Map(
				[...wanted.values()]
					.flat()
					.filter(({ key }) => !coming.has(key) && !known.has(key))
					.map((each) => [each.key, each])
			);
			yield* Effect.forEach(
				asked.values(),
				Effect.fnUntraced(function* ({ key, id, target }) {
					const records = yield* target.origin.aggregate as unknown as Host;
					const state = isUsableId(id) ? yield* records.get(id) : null;
					const isThere = !deletedIn(state) && target.origin.storedIn(state) !== null;
					known.set(key, deletedIn(state) ? 'gone' : isThere ? 'there' : 'nowhere');
				}),
				{ ...AT_ONCE, discard: true }
			);

			const problemOf = ({ path, id, key, target }: ReturnType<typeof wantedBy>[number]) => {
				const { one } = target.resource().noun;
				return at(
					path,
					known.get(key) === 'gone'
						? `The ${one} ${id} was deleted for good.`
						: `No ${one} has the ID ${id}.`
				);
			};
			const candidates = new Map(
				[
					...waiting,
					...[...fresh].map(([id, { row, record }]): Waiting => ({
						of: name,
						id,
						row,
						record,
						wanted: (wanted.get(id) ?? []).map((each) => ({
							key: each.key,
							problem: problemOf(each)
						})),
						write: writeTo(host, row, record, by, commandId)
					}))
				].map((each) => [keyOf(each.of, each.id), each])
			);
			const ready = new Map(candidates);
			const isMissing = ({ key }: Wanted) => known.get(key) !== 'there' && !ready.has(key);
			let size: number;
			do {
				size = ready.size;
				for (const [key, { wanted }] of ready) if (wanted.some(isMissing)) ready.delete(key);
			} while (ready.size < size);

			const ends = yield* Effect.forEach(
				ready.values(),
				({ of, id, write }) => Effect.map(write, (end) => ({ of, id, end })),
				AT_ONCE
			);
			for (const { of, id, end } of ends)
				if (typeof end === 'object') refused.push({ of, id, problems: [end] });
			const left = [...candidates].flatMap(([key, each]) =>
				ready.has(key) ? [] : [{ ...each, wanted: each.wanted.filter(isMissing) }]
			);
			return new Moved(
				before.brought + ends.filter(({ end }) => end === 'written').length,
				[...refusedBefore, ...refused],
				left,
				[...before.differs, ...differs]
			);
		});
};

export type BringTo<N, S extends RecordSchema, Archives extends boolean, Orders, Needs> = (
	rows: ReadonlyArray<BroughtRow<S, Archives, Orders>>,
	options: BringingRows
) => Effect.Effect<Moved, never, N | Needs>;
