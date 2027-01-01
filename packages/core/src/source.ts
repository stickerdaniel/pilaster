import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Option from 'effect/Option';
import type * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import type * as Stream from 'effect/Stream';
import type { AnyAction, InputOf, RejectionOf } from './action.ts';
import { type Counting, type Filtered, type Listing, type PartOf } from './address.ts';
import type { ActionOf, AvailableAlone, AvailableOn } from './availability.ts';
import type { Response } from './description.ts';
import { TimeZone } from './period.ts';
import type { FieldOf, RecordOf } from './record.ts';
import type { AnyResource } from './resource.ts';
import type { Command, Denied, Rejected, RejectionsOf } from './right.ts';

type Shown<Values extends { readonly id: string }> = Pick<Values, 'id'> & Partial<Values>;

export interface Row<R extends AnyResource> {
	readonly record: Shown<RecordOf<R['schema']>>;
	readonly withheld?: ReadonlyArray<FieldOf<R['schema']>>;
	readonly locked?: ReadonlyArray<FieldOf<R['schema']>>;
	readonly labels: { readonly [Field in FieldOf<R['schema']>]?: string };
	readonly deleted?: { readonly [field in string]?: readonly string[] };
	readonly available: AvailableOn<R>;
}

const Value = Schema.NullOr(Schema.Union([Schema.String, Schema.Number, Schema.Boolean]));
const Past = Schema.Union([Value, Schema.Array(Schema.String)]);

export const HistoryEntry = Schema.Struct({
	title: Schema.NullOr(Schema.String),
	person: Schema.String,
	message: Schema.NullOr(Schema.String),
	changes: Schema.Array(
		Schema.Struct({
			field: Schema.String,
			part: Schema.optionalKey(Past),
			before: Past,
			after: Past
		})
	),
	at: Schema.Number,
	revision: Schema.optionalKey(Schema.Int),
	opens: Schema.optionalKey(Schema.Boolean),
	shown: Schema.optionalKey(Schema.NullOr(Schema.String))
});
export type HistoryEntry = typeof HistoryEntry.Type;

export const Stay = Schema.Struct({
	field: Schema.String,
	part: Schema.optionalKey(Past),
	why: Schema.Literals(['closed', 'gone', 'action', 'secret', 'copied']),
	name: Schema.optionalKey(Schema.String),
	now: Schema.optionalKey(Schema.Literals(['archived', 'deleted']))
});
export type Stay = typeof Stay.Type;

export interface EarlierState<R extends AnyResource> {
	readonly values: Partial<RecordOf<R['schema']>>;
	readonly labels: Row<R>['labels'];
	readonly stays: readonly Stay[];
}

export const Deletion = Schema.Struct({
	state: Schema.Literals(['running', 'finished']),
	at: Schema.Number
});
export type Deletion = typeof Deletion.Type;

export interface Found<R extends AnyResource> extends Row<R> {
	readonly removed: boolean;
	readonly archivedReferences?: { readonly [field in string]?: readonly string[] };
	readonly deletion?: Deletion;
	readonly secrets?: { readonly closed: boolean };
	readonly history: readonly HistoryEntry[];
	readonly past?: EarlierState<R> | null;
}

export interface RowsPage<R extends AnyResource> {
	readonly entries: ReadonlyArray<Row<R>>;
	readonly previous: string | null;
	readonly next: string | null;
}

export const After = Schema.NullOr(
	Schema.Union([
		Schema.String,
		Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
		Schema.Struct({ before: Schema.String })
	])
);
export type After = typeof After.Type;
export type ListPlace = Exclude<After, string | null>;

export interface PlacedPage<R extends AnyResource> extends RowsPage<R> {
	readonly before: string | null;
}

export interface Offers {
	readonly entries: ReadonlyArray<{
		readonly id: string;
		readonly label: string;
		readonly note?: string;
		readonly detail?: Schema.Json;
		readonly taken?: boolean;
		readonly brings?: Readonly<Record<string, Schema.Json>>;
	}>;
	readonly complete: boolean;
}

export interface Asking<R extends AnyResource> {
	readonly search: string;
	readonly values: Partial<RecordOf<R['schema']>>;
	readonly fits?: boolean;
	readonly form?: string;
	readonly other?: string;
	readonly chosen?: string;
}

export interface Counted<R extends AnyResource> extends Filtered<R> {
	readonly by: PartOf<R> | null;
	readonly sum?: string;
	readonly average?: string;
	readonly last?: Last;
	readonly trend?: Trend;
	readonly each?: ForEach;
}

export const Trend = Schema.Struct({ by: Schema.String, zone: TimeZone });
export type Trend = typeof Trend.Type;

export const Last = Schema.Struct({ of: Schema.String, by: Schema.String });
export type Last = typeof Last.Type;

export const ROWS_AT_ONCE = 1000;

export const ForEach = Schema.Struct({
	through: Schema.String,
	by: Schema.optionalKey(Schema.String),
	ids: Schema.Array(Schema.String).check(Schema.isMaxLength(ROWS_AT_ONCE)),
	isWhole: Schema.optionalKey(Schema.Boolean)
});
export type ForEach = typeof ForEach.Type;

export const Tally = Schema.Struct({
	count: Schema.Int,
	before: Schema.NullOr(Schema.Int),
	parts: Schema.Array(
		Schema.Struct({ value: Value, label: Schema.NullOr(Schema.String), count: Schema.Int })
	)
});
export type Tally = typeof Tally.Type;

const Amount = Schema.NullOr(Schema.Finite);

export const Figure = Schema.Struct({
	now: Amount,
	before: Amount,
	parts: Schema.Array(Amount),
	steps: Schema.Array(Schema.Struct({ from: Schema.Finite, to: Schema.Finite, amount: Amount }))
});
export type Figure = typeof Figure.Type;

export const TallyWithFigure = Schema.Struct({
	...Tally.fields,
	figure: Schema.optionalKey(Figure)
});
export type TallyWithFigure = typeof TallyWithFigure.Type;

export const TallyWithEach = Schema.Struct({
	...TallyWithFigure.fields,
	each: Schema.optionalKey(
		Schema.Array(
			Schema.Struct({
				id: Schema.String,
				now: Schema.Finite,
				steps: Schema.Array(Schema.Finite)
			})
		)
	)
});
export type TallyWithEach = typeof TallyWithEach.Type;

interface Unknown {
	readonly _tag: 'Unknown';
}

export type ReadFailure<R extends AnyResource, Read extends keyof AnyResource['reads']> =
	| Denied<NonNullable<R['reads'][Read]>>
	| Rejected<RejectionsOf<R['reads'][Read]>>
	| Unknown
	| { readonly _tag: 'TimedOut' };

export type ListFailure<R extends AnyResource> =
	ReadFailure<R, 'list'> | { readonly _tag: 'CursorRefused' };

export type RunFailure<A extends AnyAction> =
	Denied<A['command']> | Rejected<RejectionOf<A['command']>> | Unknown;

export interface Answer<C extends Command> {
	readonly reply: C['reply'] extends Schema.Constraint ? C['reply']['Type'] : void;
	readonly response: Response;
}

export type FileFailure =
	| { readonly _tag: 'Refused'; readonly text: string }
	| { readonly _tag: 'Denied'; readonly error?: unknown }
	| { readonly _tag: 'Unknown' };

interface FileToSend {
	readonly id: string;
	readonly field: string;
	readonly type: string;
	readonly size: number;
	readonly small?: number;
}

interface KeptFile {
	readonly id: string;
	readonly key: string;
}

interface Sending {
	readonly address: string;
	readonly headers: Readonly<Record<string, string>>;
}

export type SecretFailure =
	| {
			readonly _tag: 'Rejected';
			readonly rejection: { readonly _tag: string; readonly text?: string };
	  }
	| { readonly _tag: 'Denied'; readonly error?: unknown }
	| { readonly _tag: 'Unknown' | 'TimedOut' };

export interface FileSource {
	readonly announce: (
		file: FileToSend,
		options: { readonly commandId: string }
	) => Effect.Effect<{ readonly key: string }, FileFailure>;
	readonly upload: (
		file: KeptFile
	) => Effect.Effect<Sending & { readonly small?: Sending }, FileFailure>;
	readonly open: (
		file: KeptFile & { readonly saves?: boolean }
	) => Effect.Effect<{ readonly address: string } | null, FileFailure>;
	readonly pictures?: (
		files: readonly KeptFile[]
	) => Effect.Effect<
		ReadonlyArray<{ readonly key: string; readonly address: string }>,
		FileFailure
	>;
}

export interface Source<R extends AnyResource> {
	readonly list: (
		listing: Listing<R>,
		cursor: string | null
	) => Effect.Effect<RowsPage<R>, ListFailure<R>>;
	readonly listAt?: (
		listing: Listing<R>,
		place: ListPlace
	) => Effect.Effect<PlacedPage<R>, ListFailure<R>>;
	readonly total: (counting: Counting<R>) => Effect.Effect<number, ReadFailure<R, 'total'>>;
	readonly lastPage: (
		listing: Listing<R>
	) => Effect.Effect<string | null, ReadFailure<R, 'lastPage'>>;
	readonly get: (
		id: string,
		past?: number
	) => Effect.Effect<Option.Option<Found<R>>, ReadFailure<R, 'record'>>;
	readonly watch?: (
		id: string,
		known?: Found<R>
	) => Stream.Stream<Option.Option<Found<R>>, ReadFailure<R, 'record'>>;
	readonly available: Effect.Effect<AvailableAlone<R>, ReadFailure<R, 'available'>>;
	readonly choices: (
		field: FieldOf<R['schema']>,
		asked: Asking<R>
	) => Effect.Effect<Offers, ReadFailure<R, 'choices'>>;
	readonly tally?: (counted: Counted<R>) => Effect.Effect<TallyWithEach, ReadFailure<R, 'tally'>>;
	readonly files?: Effect.Effect<FileSource, FileFailure>;
	readonly secret?: (
		id: string,
		field: string
	) => Effect.Effect<Redacted.Redacted<string> | null, SecretFailure>;
	readonly run: <A extends ActionOf<R>>(
		action: A,
		input: InputOf<A['command']>,
		options: { readonly commandId: string }
	) => Effect.Effect<Answer<A['command']>, RunFailure<A>>;
}

export interface SourceOf<Name extends string> {
	readonly '~admin/Source': Name;
}

export const Behind = Context.Reference<((since: number) => void) | undefined>('admin/Behind', {
	defaultValue: () => undefined
});

export const sourceServiceOf = <R extends AnyResource>({ resourceName }: R) =>
	Context.Service<SourceOf<R['resourceName']>, Source<R>>()(`${resourceName}/Source`);
