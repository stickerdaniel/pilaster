import type * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import { responseKindOf } from '#repo/core/internal';
import type {
	After,
	AnyAction,
	AnyResource,
	Asking,
	AvailableAlone,
	Counted,
	Counting,
	FieldOf,
	FileFailure,
	Found,
	LensReads,
	LensSource,
	Listing,
	Mistake,
	Offers,
	ListPlace,
	RecordOf,
	RejectionsOf,
	Row,
	Source,
	Tally
} from '#repo/core/internal';
import type { AnyFailure, Connection, Seen } from './connect.ts';
import type { FileCalls } from './file-source.ts';

type Reads<R extends AnyResource> = R['reads'];
type ReadName = keyof AnyResource['reads'];
type ReadOf<R extends AnyResource, Read extends ReadName> = Extract<
	Reads<R>[Read],
	Domain.Query.Any
>;
type Input<R extends AnyResource, Read extends ReadName> = Domain.Query.InputOf<ReadOf<R, Read>>;
type Result<R extends AnyResource, Read extends ReadName> = Domain.Query.ResultOf<ReadOf<R, Read>>;

interface PageOf<Entry> {
	readonly entries: readonly Entry[];
	readonly previous: string | null;
	readonly next: string | null;
}

interface PlacedPageOf<Entry> extends PageOf<Entry> {
	readonly before: string | null;
}

type EntryOf<R extends AnyResource> = Result<R, 'list'> extends PageOf<infer Entry> ? Entry : never;

type QueryNames<Q> = Q extends { readonly queryName: infer Name extends string } ? Name : never;

type Unserved<A extends Domain.Api.Any, R extends AnyResource> = Exclude<
	QueryNames<Reads<R>[keyof Reads<R>]>,
	QueryNames<A['serves'][number]>
>;

type Answers<R extends AnyResource, Read extends ReadName, Wanted, Text extends string> =
	Result<R, Read> extends Wanted
		? unknown
		: Mistake<`${ReadOf<R, Read>['queryName']} does not answer ${Text}`>;

type TellsAlone<R extends AnyResource> = [keyof AvailableAlone<R>] extends [never]
	? unknown
	: Reads<R>['available'] extends Domain.Query.Any
		? unknown
		: Mistake<`${Extract<keyof AvailableAlone<R>, string>} runs without a record, so reads needs the query available`>;

type TalliesWell<R extends AnyResource> = Reads<R>['tally'] extends Domain.Query.Any
	? Answers<R, 'tally', Tally, 'a count, the count before and the parts'>
	: unknown;

export type Fits<A extends Domain.Api.Any, R extends AnyResource> = ([Unserved<A, R>] extends [
	never
]
	? unknown
	: Mistake<`${A['apiName']} does not serve ${Unserved<A, R>}`>) &
	TellsAlone<R> &
	TalliesWell<R> &
	Answers<R, 'list', PageOf<unknown>, 'a page with entries, previous and next'> &
	Answers<R, 'total', number, 'a number'> &
	Answers<R, 'lastPage', string | null, 'a cursor or null'>;

interface Mapping<R extends AnyResource> {
	readonly list: (listing: Listing<R>, cursor: string | null) => Input<R, 'list'>;
	readonly total: (counting: Counting<R>) => Input<R, 'total'>;
	readonly lastPage: (listing: Listing<R>) => Input<R, 'lastPage'>;
	readonly record: (id: RecordOf<R['schema']>['id'], past?: number) => Input<R, 'record'>;
	readonly row: (entry: EntryOf<R>) => Row<R>;
	readonly found: (answer: NonNullable<Result<R, 'record'>>) => Found<R>;
	readonly watch?: {
		readonly view: Domain.View.Any;
		readonly state: { state(known: Found<R>): unknown }['state'];
	};
	readonly files?: FileCalls;
	readonly secret?: Domain.Query.Any;
}

interface PlaceMapping<R extends AnyResource> {
	readonly listAt?: Result<R, 'list'> extends PlacedPageOf<unknown>
		? (listing: Listing<R>, place: ListPlace) => Input<R, 'list'>
		: Mistake<`${ReadOf<R, 'list'>['queryName']} does not answer before, the cursor of its first row`>;
}

interface CursorMapping<R extends AnyResource> {
	readonly refusedCursor: RejectionsOf<Reads<R>['list']>['_tag'];
}

interface AloneMapping<R extends AnyResource> {
	readonly available: (answer: Result<R, 'available'>) => AvailableAlone<R>;
}

interface ChoicesMapping<R extends AnyResource> {
	readonly choices: {
		readonly input: (field: FieldOf<R['schema']>, asked: Asking<R>) => Input<R, 'choices'>;
		readonly entries: (
			answer: Result<R, 'choices'>,
			field: FieldOf<R['schema']>,
			asked: Asking<R>
		) => Offers;
	};
}

interface TallyMapping<R extends AnyResource> {
	readonly tally: (counted: Counted<R>) => Input<R, 'tally'>;
}

type Has<
	R extends AnyResource,
	Read extends ReadName,
	Needed
> = Reads<R>[Read] extends Domain.Query.Any ? Needed : unknown;

export type MappingOf<R extends AnyResource> = Mapping<R> &
	PlaceMapping<R> &
	([RejectionsOf<Reads<R>['list']>] extends [never] ? unknown : CursorMapping<R>) &
	Has<R, 'available', AloneMapping<R>> &
	Has<R, 'choices', ChoicesMapping<R>> &
	Has<R, 'tally', TallyMapping<R>>;

const refusedAs = (refusedCursor: string | undefined) => (failed: unknown) => {
	const refused = failed as AnyFailure;
	return refused._tag === 'Rejected' && refused.rejection._tag === refusedCursor
		? { _tag: 'CursorRefused' as const }
		: refused;
};

const takesPlaces = (query: LensReads['list']) => {
	const { after } = (query as Domain.Query.Any).definition.input as Schema.Struct.Fields;
	return Schema.is(after as Schema.Codec<After>)({ before: '' });
};

export const lensSourceOf = (connection: Connection, reads: LensReads) => {
	const ask = (read: keyof LensReads, words: object) => {
		const query = reads[read] as Domain.Query.Any;
		const taken = Object.keys(query.definition.input ?? {});
		return connection.ask(query, Struct.pick(words, taken as never));
	};
	const list = (listing: Listing<AnyResource>, after: After) =>
		ask('list', { ...listing, after }).pipe(
			Effect.map((page) => {
				const { entries, ...cursors } = page as PlacedPageOf<Omit<Row<AnyResource>, 'available'>>;
				return { entries: entries.map((entry) => ({ ...entry, available: {} })), ...cursors };
			}),
			Effect.mapError(refusedAs('CursorRefused'))
		);
	return {
		list,
		...(takesPlaces(reads.list) && { listAt: list }),
		total: (counting) => ask('total', counting),
		lastPage: (listing) => ask('lastPage', listing)
	} as LensSource;
};

export const sourceOf = <R extends AnyResource>(
	connection: Connection,
	{ reads, schema, noun }: R,
	mapping: MappingOf<R>
): Source<R> => {
	const { list, total, lastPage, record, row, found, watch, files, secret, ...rest }: Mapping<R> =
		mapping;
	const { listAt } = mapping as {
		readonly listAt?: (listing: Listing<R>, place: ListPlace) => Input<R, 'list'>;
	};
	const {
		refusedCursor,
		available,
		choices,
		tally
	}: Partial<CursorMapping<R> & AloneMapping<R> & ChoicesMapping<R> & TallyMapping<R>> = rest;

	const ask = <Read extends ReadName>(
		read: Read,
		input: Input<R, Read>,
		atLeast?: Parameters<Connection['ask']>[2]
	) => connection.ask(reads[read] as ReadOf<R, Read>, input, atLeast);

	const idOf = Schema.decodeUnknownOption(
		Schema.toType(schema.fields['id'] as Schema.Codec<RecordOf<R['schema']>['id']>)
	);

	const find = (address: string, atLeast?: Parameters<Connection['ask']>[2], past?: number) =>
		Option.match(idOf(address), {
			onNone: () => Effect.succeedNone,
			onSome: (id) =>
				Effect.map(ask('record', record(id, past), atLeast), (answer) =>
					Option.map(Option.fromNullishOr(answer), found)
				)
		});

	const read = (input: Input<R, 'list'>) =>
		ask('list', input).pipe(
			Effect.map((page) => {
				const { entries, previous, next, ...above } = page as PageOf<EntryOf<R>>;
				return { entries: entries.map(row), previous, next, ...above };
			}),
			Effect.mapError(refusedAs(refusedCursor))
		);

	return {
		list: (listing, cursor) => read(list(listing, cursor)),
		...(listAt && {
			listAt: (listing: Listing<R>, place: ListPlace) => read(listAt(listing, place))
		}),
		total: (counting) => ask('total', total(counting)),
		lastPage: (listing) => ask('lastPage', lastPage(listing)),
		...(tally && { tally: (counted: Counted<R>) => ask('tally', tally(counted)) }),
		get: (id, past) => find(id, undefined, past),
		...(watch && {
			watch: (id: string, known?: Found<R>) =>
				connection.watch(watch.view, id).pipe(
					Stream.catchTag('Rejected', () =>
						Stream.succeed<Seen>({ state: undefined, receipt: null })
					),
					Stream.zipWithIndex,
					Stream.filter(
						([{ state }, index]) => index > 0 || !known || !Equal.equals(state, watch.state(known))
					),
					Stream.filterEffect(([seen]) => Effect.map(connection.isOwn(seen), (own) => !own)),
					Stream.mapEffect(([{ receipt }]) =>
						connection.afterOwn(find(id, receipt ? [receipt] : []))
					)
				)
		}),
		available: available ? Effect.map(ask('available', {}), available) : Effect.succeed({}),
		choices: (field, asked) =>
			choices
				? Effect.map(
						asked.form === undefined
							? ask('choices', choices.input(field, asked))
							: connection.askOnce(
									asked.form,
									reads.choices as ReadOf<R, 'choices'>,
									choices.input(field, asked)
								),
						(answer) => choices.entries(answer, field, asked)
					)
				: Effect.succeed({ entries: [], complete: true }),
		...(files && {
			files: Effect.map(
				Effect.tryPromise({
					try: () => import('./file-source.ts'),
					catch: (): FileFailure => ({ _tag: 'Unknown' })
				}),
				({ fileSourceOf }) => fileSourceOf(connection, files, noun)
			)
		}),
		...(secret && {
			secret: (id: string, field: string) => connection.ask(secret, { id, field })
		}),
		run: (action: AnyAction, input: object, { commandId }: { readonly commandId: string }) =>
			Effect.map(
				connection.send(action.command as unknown as Domain.Command.Any, input, commandId),
				(reply) => ({ reply, response: { kind: responseKindOf(action), refers: [] } })
			)
	} as Source<R>;
};
