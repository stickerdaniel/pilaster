import * as Effect from 'effect/Effect';

export interface OfAggregate {
	readonly aggregate: string;
	readonly resource: string;
}

export interface DeletedRow {
	readonly id: string;
	readonly by: string;
}

export interface DeletionRows {
	readonly begin: (
		aggregate: string,
		deleted: DeletedRow & { readonly at: number | null }
	) => Effect.Effect<void>;
	readonly finish: (aggregate: string, id: string) => Effect.Effect<void>;
	readonly due: (aggregate: string, before?: number) => Effect.Effect<readonly string[]>;
	readonly among: (
		aggregate: string,
		ids?: readonly string[]
	) => Effect.Effect<readonly DeletedRow[]>;
	readonly resourcesOf: (aggregate: string) => Effect.Effect<readonly string[]>;
	readonly emptiedFor: (aggregate: string, id: string) => Effect.Effect<readonly string[]>;
	readonly emptied: (aggregate: string, id: string, resource: string) => Effect.Effect<void>;
	readonly forget: (aggregate: string, ids: readonly string[]) => Effect.Effect<void>;
	readonly named: (aggregate: string, named: NamedLinks) => Effect.Effect<readonly string[]>;
	readonly lacksRecords: (aggregate: string, table: string) => Effect.Effect<boolean>;
}

export interface NamedLinks {
	readonly begins: string;
	readonly ends: string;
	readonly field: string;
	readonly id: string;
}

export interface OpenedTable extends OfAggregate {
	readonly forget: (id: string) => void;
	readonly named: (named: NamedLinks) => readonly string[];
	readonly records: () => readonly string[];
	readonly has: (id: string) => boolean;
}

interface Kept extends DeletedRow {
	readonly aggregate: string;
	due: number | null;
	readonly emptied: Set<string>;
}

export const memoryDeletions = (tables: ReadonlyMap<string, OpenedTable>) => {
	const kept = new Map<string, Kept>();
	const keyOf = (aggregate: string, id: string) => JSON.stringify([aggregate, id]);
	const deletedFrom = (aggregate: string) =>
		[...kept.values()].filter((row) => row.aggregate === aggregate);
	const tablesOf = (aggregate: string) =>
		[...tables.values()].filter((table) => table.aggregate === aggregate);
	const idsFrom = (resource: string) =>
		[...tables.values()]
			.filter((table) => table.resource === resource)
			.flatMap(({ aggregate }) => deletedFrom(aggregate).map(({ id }) => id));
	const rows: DeletionRows = {
		begin: (aggregate, { id, by, at }) =>
			Effect.sync(() => {
				const key = keyOf(aggregate, id);
				if (!kept.has(key)) kept.set(key, { aggregate, id, by, due: at, emptied: new Set() });
			}),
		finish: (aggregate, id) =>
			Effect.sync(() => {
				const row = kept.get(keyOf(aggregate, id));
				if (row) row.due = null;
			}),
		due: (aggregate, before = Infinity) =>
			Effect.sync(() =>
				deletedFrom(aggregate).flatMap(({ id, due }) => (due !== null && due <= before ? [id] : []))
			),
		among: (aggregate, ids) =>
			Effect.sync(() => deletedFrom(aggregate).filter(({ id }) => ids?.includes(id) ?? true)),
		resourcesOf: (aggregate) =>
			Effect.sync(() => [...new Set(tablesOf(aggregate).map(({ resource }) => resource))]),
		emptiedFor: (aggregate, id) =>
			Effect.sync(() => [...(kept.get(keyOf(aggregate, id))?.emptied ?? [])]),
		emptied: (aggregate, id, resource) =>
			Effect.sync(() => void kept.get(keyOf(aggregate, id))?.emptied.add(resource)),
		forget: (aggregate, ids) =>
			Effect.sync(() => {
				for (const table of tablesOf(aggregate)) ids.forEach(table.forget);
			}),
		named: (aggregate, named) =>
			Effect.sync(() => [...new Set(tablesOf(aggregate).flatMap((table) => table.named(named)))]),
		lacksRecords: (aggregate, name) =>
			Effect.sync(() =>
				tablesOf(aggregate).some((table) =>
					table.records().some((id) => !tables.get(name)?.has(id))
				)
			)
	};
	const isDeleted = (aggregate: string, id: string) => kept.has(keyOf(aggregate, id));
	return { rows, deletedFrom: idsFrom, isDeleted };
};
