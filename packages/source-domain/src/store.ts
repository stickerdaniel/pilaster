import type * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import {
	folded,
	languagesOf,
	soughtIn,
	type After,
	type Contains,
	type Present,
	type RecordSchema
} from '#repo/core/internal';
import type { DeletionRows, OfAggregate } from './deletion-rows.ts';
import { kindOf } from './flat.ts';
import type { Cell } from './paging.ts';
import type { CursorRefused } from './refusals.ts';
import type { HereRows } from './here-rows.ts';
import type { NoticeRows } from './notice-rows.ts';
import type { RunRows } from './run-rows.ts';
import type { KeysNote } from './secret-service.ts';

export interface TableShape<S extends RecordSchema = RecordSchema> {
	readonly name: string;
	readonly of?: OfAggregate;
	readonly schema: S;
	readonly search: readonly string[];
	readonly filters: readonly string[];
	readonly sorts: readonly string[];
	readonly by?: string;
	readonly placedWithin?: string;
	readonly ends?: readonly [string, string];
	readonly asks?: boolean;
	readonly unique?: ReadonlyArray<readonly string[]>;
}

interface Text {
	readonly term: string;
	readonly fields: readonly string[];
	readonly as?: 'words' | 'text' | 'start';
}

export interface Related {
	readonly table: string;
	readonly where: Domain.Filter<AnyRow>;
	readonly search?: Text;
}

export interface Referred extends Pick<Related, 'table' | 'where'> {
	readonly fields?: readonly string[];
}

export interface Within {
	readonly [field: string]: Related;
}

export interface Held {
	readonly table: string;
	readonly through: string;
	readonly where: Domain.Filter<AnyRow>;
	readonly within?: Within;
}

export interface Asked<Row> {
	readonly where: Domain.Filter<Row>;
	readonly has: { readonly [name in string]: Held };
}

export interface Sought extends Text {
	readonly refers: { readonly [field in string]: readonly string[] | Referred };
}

export interface Selection<Row> {
	readonly where: Domain.Filter<Row>;
	readonly within?: Within;
	readonly either?: ReadonlyArray<Pick<Selection<Row>, 'where' | 'within'>>;
	readonly asked?: ReadonlyArray<Asked<Row>>;
	readonly search?: Sought;
	readonly contains?: { readonly [field in string]?: ReadonlyArray<Contains | null | Present> };
	readonly alike?: { readonly [field in string]: Cell };
}

export interface Order {
	readonly by: string;
	readonly descending: boolean;
}

export interface Write<Row> {
	readonly id: string;
	readonly row: Row | null;
	readonly stream: string;
	readonly seq: number;
	readonly lacksPast?: boolean;
}

export interface Seen {
	readonly lacksPast: boolean;
	readonly seqIn: (stream: string) => number;
}

export interface Standing<Row> extends Seen {
	readonly row: Row | null;
}

export interface Kept {
	readonly id: string;
	readonly version: number;
}

export interface KeptEvent {
	readonly id: string;
	readonly event: { readonly _tag: string };
	readonly envelope: {
		readonly id: string;
		readonly stream: string;
		readonly seq: number;
		readonly at: number;
		readonly commandId: string;
		readonly correlationId?: string;
	};
}

export interface Journal {
	readonly page: (after?: string) => Effect.Effect<readonly Kept[]>;
	readonly since: (at: number) => Effect.Effect<readonly Kept[]>;
	readonly events: (ids: readonly string[]) => Effect.Effect<readonly KeptEvent[]>;
}

export interface Amount {
	readonly count: number;
	readonly held: number;
	readonly sum: number;
}

export interface Group extends Amount {
	readonly value: Cell;
}

export interface Measure {
	readonly field: string;
	readonly as: 'sum' | 'average';
}

export interface InRow extends Amount {
	readonly id: string;
	readonly step: number;
}

export interface Steps {
	readonly by: string;
	readonly starts: readonly number[];
}

export interface Reading {
	readonly at: number;
	readonly amount: number;
}

export interface ReadingsAsked {
	readonly of: string;
	readonly by: string;
	readonly among: { readonly most: number } | { readonly starts: readonly number[] };
}

export interface Tallied extends Amount {
	readonly parts: readonly Group[];
}

export interface Table<Row> {
	readonly write: (writes: ReadonlyArray<Write<Row>>) => Effect.Effect<void>;
	readonly page: (
		selection: Selection<Row>,
		order: Order,
		after: After,
		take: number
	) => Effect.Effect<
		{
			readonly entries: readonly Row[];
			readonly previous: string | null;
			readonly before: string | null;
			readonly next: string | null;
		},
		CursorRefused
	>;
	readonly lastCursor: (
		selection: Selection<Row>,
		order: Order,
		take: number
	) => Effect.Effect<string | null>;
	readonly count: (selection: Selection<Row>) => Effect.Effect<number>;
	readonly find: (
		selection: Selection<Row>,
		by: string,
		take: number,
		beginning?: Sought
	) => Effect.Effect<{ readonly entries: readonly Row[]; readonly count: number }>;
	readonly tally: (
		selection: Selection<Row>,
		by: keyof Row & string,
		most: number,
		measure?: Measure
	) => Effect.Effect<Tallied>;
	readonly amounts: (
		selection: Selection<Row>,
		field?: string,
		steps?: Steps
	) => Effect.Effect<readonly Amount[]>;
	readonly amountsInRows: (
		selection: Selection<Row>,
		through: string,
		field?: string,
		steps?: Steps
	) => Effect.Effect<readonly InRow[]>;
	readonly readings: (
		selection: Selection<Row>,
		asked: ReadingsAsked
	) => Effect.Effect<readonly Reading[]>;
	readonly words: (
		selection: Selection<Row>,
		field: keyof Row & string
	) => Effect.Effect<readonly string[]>;
	readonly all: (selection: Selection<Row>) => Effect.Effect<readonly Row[]>;
	readonly seen: (ids: readonly string[]) => Effect.Effect<ReadonlyMap<string, Seen>>;
	readonly standing: (ids: readonly string[]) => Effect.Effect<ReadonlyMap<string, Standing<Row>>>;
}

export interface AnyRow {
	readonly id: string;
}

export interface CountedRows {
	readonly table: string;
	readonly selection: Selection<AnyRow>;
}

export type Fields = RecordSchema['fields'];

export const languagesIn = (fields: Fields, field: string) => {
	const schema = fields[field];
	return (schema && languagesOf(schema)) ?? [];
};

export const termIn = (text: string) => folded(text).trim();

export const wordsOf = ({ term, as = 'words' }: Pick<Text, 'term' | 'as'>) =>
	as === 'words' ? soughtIn(term) : [folded(term)];

export const relatedBy = ({ fields, ...related }: Referred, term: string, as?: Text['as']) => ({
	...related,
	...(fields && { search: { term, fields, ...(as && { as }) } })
});

export const asText = (search: Sought | undefined): Sought | undefined =>
	search && wordsOf(search).length > 1 ? { ...search, as: 'text' } : undefined;

export const kindIn = (fields: Fields, field: string) => {
	const schema = fields[field];
	return languagesIn(fields, field).length > 0 ? 'string' : schema && kindOf(schema);
};

export const NOTHING: Amount = { count: 0, held: 0, sum: 0 };

export const amountIn = ({ count, held, sum }: Amount, measure?: Measure) => {
	if (!measure) return count;
	if (measure.as === 'sum') return sum;
	return held === 0 ? null : sum / held;
};

const EXACT_DIGITS = 15;

export const exact = (sum: number) => Number(sum.toPrecision(EXACT_DIGITS));

export class RecordStore extends Context.Service<
	RecordStore,
	{
		readonly table: <S extends RecordSchema>(
			shape: TableShape<S>
		) => Effect.Effect<Table<S['Type']>>;
		readonly counts: (
			asked: readonly CountedRows[],
			most: number
		) => Effect.Effect<ReadonlyArray<number | undefined>>;
		readonly runs: RunRows;
		readonly deletions: DeletionRows;
		readonly here: HereRows;
		readonly notices: NoticeRows;
		readonly secretKeys: KeysNote;
		readonly eventsInMemory: boolean;
		readonly journalOf: (aggregate: Domain.Aggregate.Any) => Effect.Effect<Journal | undefined>;
	}
>()('source-domain/RecordStore') {
	static readonly layerMemory = Layer.effect(
		RecordStore,
		Effect.map(
			Effect.promise(() => import('./server.ts')),
			({ memoryStore }) => memoryStore()
		)
	);
}

export class StoreOfGuards extends Context.Service<StoreOfGuards, RecordStore['Service']>()(
	'source-domain/StoreOfGuards'
) {}
export const storeOfGuardsLive = Layer.effect(StoreOfGuards, RecordStore);

export const openRunRows = Effect.map(RecordStore, ({ runs }) => runs);
export const openDeletions = Effect.map(RecordStore, ({ deletions }) => deletions);
export const openHereRows = Effect.map(RecordStore, ({ here }) => here);
export const openCounts = Effect.map(RecordStore, ({ counts }) => counts);
export const openKeysNote = Effect.map(RecordStore, ({ secretKeys }) => secretKeys);
export const openNoticeRows = Effect.map(RecordStore, ({ notices }) => notices);
export const openEventsInMemory = Effect.map(RecordStore, ({ eventsInMemory }) => eventsInMemory);
export const openJournals = Effect.map(RecordStore, ({ journalOf }) => journalOf);
