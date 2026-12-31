import type * as Domain from '@alchemy.run/domain';
import type { List, Provides } from '@alchemy.run/domain/Middleware';
import type { Implementation } from '@alchemy.run/domain/Query';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	askableIn,
	isOwn,
	lensOn,
	MOST_AT_A_TIME,
	refuse,
	type Mistake,
	type OwnLens,
	type Right
} from '#repo/core/internal';
import type { Listed } from './origin.ts';
import type { Filtered } from './reader.ts';
import { filteredBy, filteredByOwn } from './reads.ts';
import { rightsIn } from './standing.ts';

interface PageOfOwn {
	readonly entries: ReadonlyArray<{ readonly record: Readonly<Record<string, unknown>> }>;
	readonly next: string | null;
}

type OnMany<Actions> = Extract<Actions, { readonly many: true }>;
type PageOf<L> = L extends { readonly kind: 'OwnLens'; readonly reads: { readonly list: infer Q } }
	? Q
	: never;

type Served<Q> = Q extends Context.Key<infer Its, Implementation> ? Its : never;

export type PagesRead<R> = R extends {
	readonly lenses: ReadonlyArray<infer L>;
	readonly update: infer Update;
	readonly actions: ReadonlyArray<infer A>;
}
	? [OnMany<A | Update>] extends [never]
		? never
		: Served<PageOf<L>>
	: never;

type Besides<Q, Id> = Q extends { readonly middleware: infer Ms extends List }
	? Exclude<Provides<Ms>, Id>
	: never;

export type ReadAlone<L, Actions, Id> = [OnMany<Actions>] extends [never]
	? unknown
	: string extends NameOf<PageOf<L>>
		? unknown
		: [Besides<PageOf<L>, Id>] extends [never]
			? unknown
			: Mistake<`${NameOf<PageOf<L>>} fills a lens whose rows a run reads, and a run knows the person alone. Its middleware also provides ${KeyOf<Besides<PageOf<L>, Id>>}: use one that provides the person alone`>;
type NameOf<Q> = Q extends { readonly queryName: infer Name extends string } ? Name : never;
export type KeyOf<Provided> = Provided extends { readonly key: infer Key extends string }
	? Key
	: 'another context';

export type OwnRows = (asked: Filtered) => Effect.Effect<ReadonlySet<string>, unknown>;

export const lensNamedIn = (chosen: unknown) =>
	typeof chosen === 'object' && chosen !== null && 'lens' in chosen ? chosen.lens : undefined;

const lensIn = ({ resource }: Pick<Listed, 'resource'>, chosen: unknown) => {
	const named = lensNamedIn(chosen);
	return resource().lenses.find(({ lensId }) => lensId === named);
};

export const ownLensIn = (listed: Pick<Listed, 'resource'>, chosen: unknown) => {
	const lens = lensIn(listed, chosen);
	return lens && isOwn(lens) ? lens : undefined;
};

export const lacksLens = (listed: Pick<Listed, 'resource'>, chosen: unknown) =>
	lensNamedIn(chosen) !== undefined && !lensIn(listed, chosen);

export const lacksFilter = (listed: Listed, chosen: unknown) => {
	if (typeof chosen !== 'object' || chosen === null || !('filters' in chosen)) return false;
	const [whole, lens] = [listed.resource(), lensIn(listed, chosen)];
	const filterable = askableIn(lens ? lensOn(whole, lens) : whole);
	const { filters } = lens && isOwn(lens) ? filteredByOwn(lens) : filteredBy(listed);
	const read = Schema.decodeUnknownOption(Schema.toCodecJson(filters));
	return (
		Object.keys(Object(chosen.filters)).some((name) => !filterable.includes(name)) ||
		Option.isNone(read(chosen.filters))
	);
};

export const rightsOfOwn = ({ right, reads }: OwnLens): readonly Right[] =>
	rightsIn([
		...(right ? [right] : []),
		...[reads.list, reads.total, reads.lastPage].flatMap(({ middleware }) => middleware)
	]);

const rowsOf = Effect.fnUntraced(function* (
	resourceName: string,
	{ lensId, reads, record: { by }, sort }: OwnLens
) {
	const query = reads.list as unknown as Domain.Query.Any;
	const { queryName, definition } = query;
	const found = yield* Effect.serviceOption(query as unknown as Context.Key<never, Implementation>);
	if (Option.isNone(found))
		return refuse(
			`A run on the lens ${lensId} of ${resourceName} asks ${queryName}, and the layer of Records.all lacks it. Give it the layer of ${queryName} with Layer.provide`
		);
	const { handle } = found.value;
	const input = definition.input ?? {};
	const codec = Schema.toCodecJson(Schema.Struct(input)) as unknown as Schema.Codec<
		object,
		Schema.Json
	>;
	const pageAfter = Effect.fnUntraced(function* (asked: Filtered, after: string | null) {
		const words = {
			search: asked.search,
			filters: asked.filters,
			sort: { by: sort.by, descending: sort.descending ?? false },
			take: MOST_AT_A_TIME,
			after
		};
		const sent = yield* Schema.encodeEffect(codec)(
			Struct.pick(words, Object.keys(input) as never),
			{
				onExcessProperty: 'error'
			}
		);
		const taken = yield* Schema.decodeEffect(codec)(sent);
		return (yield* handle(taken, undefined)) as PageOfOwn;
	});
	const read: OwnRows = Effect.fnUntraced(function* (asked) {
		const ids = new Set<string>();
		let after: string | null = null;
		do {
			const { entries, next }: PageOfOwn = yield* pageAfter(asked, after);
			for (const { record } of entries) {
				const id = record[by];
				if (typeof id === 'string' && id !== '') ids.add(id);
			}
			after = next;
		} while (after !== null);
		return ids;
	});
	return [lensId, read] as const;
});

export const ownRowsOf = ({ resourceName, resource }: Listed) =>
	Effect.map(
		Effect.forEach(resource().lenses.filter(isOwn), (lens) => rowsOf(resourceName, lens)),
		(rows) => new Map(rows)
	);
