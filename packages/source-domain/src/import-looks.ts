import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import { fieldOf, mayHide } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { kindOf } from './flat.ts';
import type { Importing } from './import.ts';
import type { Values } from './import-texts.ts';
import { offersOf } from './origin.ts';
import { openRows, titleIn, type Person, type Reader } from './reader.ts';
import { offeredTo } from './references.ts';
import { isInSight, rowsFor, withheldFrom, type AnyRecord, type Where } from './sight.ts';
import { openDeletions, termIn } from './store.ts';

interface Host {
	readonly get: (id: string) => Effect.Effect<unknown>;
}

export const keyIn = (by: string | undefined, values: Values) => {
	const value = by === undefined ? undefined : values[by];
	return (typeof value === 'string' && value !== '') || typeof value === 'number'
		? value
		: undefined;
};

const isGiven = (value: unknown) => value !== null && value !== '';

const IDENTIFYING = ['email', 'slug'];

const grouped = <Key, Item>(items: ReadonlyArray<readonly [Key, Item]>) =>
	new Map(
		[...Map.groupBy(items, ([key]) => key)].map(([key, among]) => [
			key,
			among.map(([, item]) => item)
		])
	);

export const looksOf = (
	{ holds }: Pick<Setup<never, never>, 'holds'>,
	{ listed, by }: Pick<Importing, 'listed' | 'by'>,
	{ rowsOf }: Pick<Reader, 'rowsOf'>
) =>
	Effect.gen(function* () {
		const { origin } = listed;
		const resource = listed.resource();
		const { schema, sees } = origin.sighted;
		const sighted = { schema, sees, access: resource.access };
		const { fields } = sighted.schema;
		const own = yield* openRows(listed);
		const deletions = yield* openDeletions;
		const host = yield* origin.aggregate as unknown as Context.Key<never, Host>;
		const offers = yield* Effect.forEach(offersOf(listed), ({ field, target }) =>
			Effect.map(openRows(target), (table) => [field, { target, table }] as const)
		);
		const targets = new Map(offers);
		const hiddenIn = (person: Person, record: AnyRecord) => withheldFrom(sighted, person, record);
		const inUse = (person: Person, ...where: readonly Where[]) =>
			own.all({ where: { AND: [rowsFor(sighted, person), origin.choosable, ...where] } });

		const statesNow = (ids: readonly string[]) =>
			Effect.map(
				Effect.forEach(ids, (id) => Effect.map(host.get(id), (state) => [id, state] as const), {
					concurrency: 20
				}),
				(states) => new Map(states)
			);

		const statesOf = Effect.fnUntraced(function* (ids: readonly string[]) {
			const asked = [...new Set(ids)];
			const held = yield* own.all({ where: { id: { in: asked } } as Where });
			const deleted = yield* deletions.among(origin.aggregate.aggregateName, asked);
			const known = [...held, ...deleted].map(({ id }) => id);
			return yield* statesNow(known);
		});

		const isSeen = (person: Person, state: unknown) => {
			const record = origin.storedIn(state);
			return record !== null && isInSight(sighted, person, record);
		};

		const byKey = Effect.fnUntraced(function* (
			person: Person,
			keys: ReadonlyArray<string | number>
		) {
			if (by === undefined || keys.length === 0) return new Map<unknown, readonly string[]>();
			const found = yield* inUse(person, { [by]: { in: [...new Set(keys)] } } as Where);
			return grouped(
				found
					.filter((record) => !hiddenIn(person, record).includes(by))
					.map((record) => [record[by], record.id] as const)
			);
		});

		const alike = Effect.fnUntraced(function* (person: Person, rows: readonly Values[]) {
			const isPlain = (field: string) => fields[field] && kindOf(fields[field]) !== undefined;
			const wanted = rows.flatMap((values) => {
				const plain = Object.entries(values).filter(([field]) => isPlain(field));
				const isAsked =
					plain.some(([, value]) => isGiven(value)) &&
					plain.every(([, value]) => !(value instanceof Object));
				return isAsked ? [Object.fromEntries(plain)] : [];
			});
			if (wanted.length === 0) return () => undefined;
			const found = yield* inUse(person, { OR: wanted as readonly Where[] });
			const seen = yield* rowsOf(person, found);
			return (values: Values) =>
				Object.values(values).some(isGiven)
					? seen.find(({ record, withheld }) =>
							Object.entries(values).every(
								([field, value]) => !withheld.includes(field) && Equal.equals(record[field], value)
							)
						)?.record.id
					: undefined;
		});

		const called = Effect.fnUntraced(function* (
			person: Person,
			field: string,
			names: ReadonlySet<string>
		) {
			const offer = targets.get(field);
			const found = new Map<string, readonly string[]>();
			if (!offer) return { found, noun: { one: 'record', other: 'records' } };
			const { target, table } = offer;
			const { right, noun } = target.resource();
			const mayOpen = holds(person as never)(right.record);
			const isNamed = mayOpen && !mayHide(target.resource(), person)(target.title);
			const offered = offeredTo(holds as never, person, target);
			const asked = [...names];
			const isPlain = kindOf(target.origin.sighted.schema.fields[target.title] as never);
			const titled = !isNamed
				? []
				: isPlain
					? yield* table.all({
							where: { AND: [offered, { [target.title]: { in: asked } } as Where] }
						})
					: (yield* Effect.forEach(
							asked,
							(name) =>
								table.all({
									where: offered,
									search: { term: termIn(name), fields: [target.title], refers: {} }
								}),
							{ concurrency: 4 }
						)).flat();
			const byTitle = grouped(
				titled.map((record) => [titleIn(target, record), record.id] as const)
			);
			const byId = yield* table.all({ where: { AND: [offered, { id: { in: asked } }] } });
			for (const name of asked) {
				const isId = byId.some(({ id }) => id === name);
				found.set(name, isId ? [name] : [...new Set(byTitle.get(name))]);
			}
			const { fields: held } = target.origin.sighted.schema;
			const { imports, title } = target.resource();
			const isHidden = mayHide(target.resource(), person);
			const telling = Object.entries(held).flatMap(([id, schema]) =>
				id !== title &&
				kindOf(schema as never) === 'string' &&
				(id === imports?.by || IDENTIFYING.includes(fieldOf(id, schema).kind)) &&
				!isHidden(id)
					? [id]
					: []
			);
			const nobody = asked.filter((name) => found.get(name)?.length === 0);
			if (!mayOpen || telling.length === 0 || nobody.length === 0) return { found, noun };
			const told = yield* table.all({
				where: {
					AND: [
						offered,
						{ OR: telling.map((id) => ({ [id]: { in: nobody } })) as readonly Where[] }
					]
				}
			});
			for (const name of nobody)
				found.set(
					name,
					told.filter((record) => telling.some((id) => record[id] === name)).map(({ id }) => id)
				);
			return { found, noun };
		});

		return { fields, statesOf, statesNow, isSeen, byKey, alike, called };
	});
