import type { Receipt } from '@alchemy.run/domain/Rewrite';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { Actor } from './flat.ts';
import { importOnce, type Imports } from './importing.ts';
import { endIdOf, linksWith, pairIn, type Between } from './link-ids.ts';
import { emptierOf } from './link.ts';
import { referencesOf, type Listed } from './origin.ts';
import { openDeletions } from './store.ts';

class Links extends Context.Reference<readonly Listed[]>('source-domain/Links', {
	defaultValue: () => []
}) {}

export const linksLive = (links: readonly Listed[]) => Layer.succeed(Links, links);

interface Host extends Imports {
	readonly rewrite: (
		id: string,
		rewrite: object,
		options: { readonly rewriteId: string }
	) => Effect.Effect<Receipt, unknown>;
	readonly rewritten: (
		receipt: Receipt,
		options: { readonly timeout: '10 minutes' }
	) => Effect.Effect<void, unknown>;
}

interface List {
	readonly ids: readonly string[];
	readonly closed: boolean;
}

interface Linked {
	readonly record?: Readonly<Record<string, unknown>>;
	readonly ended?: true;
}

type Emptying = new () => object;

const ONCE = { rewriteId: 'deleted' };
const PATIENTLY = { timeout: '10 minutes' } as const;
const AT_ONCE = { concurrency: 8, discard: true } as const;

const hostOf = (aggregate: unknown) => aggregate as Context.Key<never, Host>;

const sidesOf = (listed: Listed) =>
	Effect.gen(function* () {
		const { aggregateName } = listed.origin.aggregate;
		const sides = (yield* Links).flatMap((resource) => {
			const { link, aggregate } = resource.origin;
			if (!link) return [];
			const references = referencesOf(resource);
			return link.between.flatMap((field, at) => {
				const { target } = references.find((each) => each.field === field) ?? {};
				return target?.origin.aggregate.aggregateName === aggregateName
					? [{ resource, link, aggregate, field, side: at as 0 | 1 }]
					: [];
			});
		});
		return yield* Effect.forEach(sides, (side) =>
			Effect.map(Effect.all([hostOf(side.aggregate), hostOf(side.link.End)]), ([links, lists]) => ({
				...side,
				links,
				lists,
				heldBy: (id: string) =>
					Effect.map(lists.get(endIdOf(side.field, id)), (list) => (list as List).ids)
			}))
		);
	});

export const linkedIdsOf = (listed: Listed) =>
	Effect.map(
		sidesOf(listed),
		(sides) => (id: string) =>
			Effect.map(
				Effect.forEach(sides, ({ resource, heldBy }) =>
					Effect.map(heldBy(id), (ids) => ({ resource, ids }))
				),
				(held) =>
					[...Map.groupBy(held, ({ resource }) => resource)].map(([resource, each]) => ({
						resource,
						ids: [...new Set(each.flatMap(({ ids }) => ids))]
					}))
			)
	);

const endsOf = (link: string, between: Between, side: 0 | 1, id: string, held: Linked | null) => {
	const pair = pairIn(link);
	const other = held?.record?.[between[side === 0 ? 1 : 0]];
	const found = pair ?? (side === 0 ? [id, String(other ?? '')] : [String(other ?? ''), id]);
	return { [between[0]]: found[0], [between[1]]: found[1] };
};

export const unlinkingOf = (listed: Listed) =>
	Effect.gen(function* () {
		const sides = yield* sidesOf(listed);
		const deletions = yield* openDeletions;
		return (id: string, by: Actor) => {
			const done = new Set<string>();
			const unlinkSide = Effect.fn(function* ({
				aggregate,
				link: { between, Grew, Closed, Deleted },
				field,
				side,
				links,
				lists,
				heldBy
			}: (typeof sides)[number]) {
				const { aggregateName } = aggregate;
				const Emptying = emptierOf(aggregateName, aggregate) as unknown as Emptying;
				const list = endIdOf(field, id);
				const close = (_: number, held: unknown) =>
					(held as List).closed ? undefined : new Closed({});
				yield* importOnce(lists, list, close, 'closed');
				const held = yield* heldBy(id);
				const named = yield* deletions.named(aggregateName, {
					...linksWith(side, id),
					field,
					id
				});
				const unlisted = named.filter((link) => !held.includes(link));
				yield* Effect.forEach(
					unlisted,
					(link) =>
						Effect.gen(function* () {
							const ends = endsOf(link, between, side, id, (yield* links.get(link)) as Linked);
							const grow = () => new Grew({ ids: [link] });
							yield* Effect.forEach(
								[...new Set([list, ...between.map((each) => endIdOf(each, String(ends[each])))])],
								(each) => importOnce(lists, each, grow, `found ${link}`),
								{ discard: true }
							);
						}),
					AT_ONCE
				);
				const keyOf = (link: string) => `${aggregateName}/${link}`;
				const left = [...held, ...unlisted].filter((link) => !done.has(keyOf(link)));
				if (left.length === 0) return;
				const receipts = yield* Effect.forEach(
					left,
					(link) =>
						Effect.gen(function* () {
							yield* deletions.begin(aggregateName, { id: link, by: by.id, at: null });
							const end = (_: number, state: unknown) => {
								const held = state as Linked | null;
								if (held?.ended) return undefined;
								const ends = endsOf(link, between, side, id, held);
								const wasLinked = held !== null;
								return new (Deleted as unknown as new (gone: object) => object)({
									id: link,
									...ends,
									by,
									wasLinked
								});
							};
							yield* importOnce(links, link, end, 'deleted');
							return yield* links.rewrite(link, new Emptying(), ONCE);
						}),
					{ concurrency: AT_ONCE.concurrency }
				);
				yield* Effect.forEach(receipts, (receipt) => links.rewritten(receipt, PATIENTLY), AT_ONCE);
				yield* deletions.forget(aggregateName, left);
				for (const link of left) done.add(keyOf(link));
			});
			return Effect.forEach(sides, unlinkSide, { discard: true });
		};
	});
