import * as Effect from 'effect/Effect';
import { mergedInto, offersIn, refuse, relationsOf } from '#repo/core/internal';
import { askedWith } from './asked.ts';
import { fittingFor, placesIn, printFollowed } from './fitting.ts';
import { initialsOf } from './flat.ts';
import { listedByOffers, listedFor, listedOf } from './origin.ts';
import { openPlaces } from './reader.ts';
import type { AnyRecord, Where } from './sight.ts';
import { NOTHING, recordOf } from './standing-of.ts';
import type { Held, Input, Offering, StandingFor } from './standing.ts';

type Values = Readonly<Record<string, unknown>>;

interface Saved {
	readonly record: Values & { readonly id: string };
	readonly sent: readonly string[];
}

const savedBy = Effect.fnUntraced(function* ({ aggregate, schema }: Offering, input: Input) {
	const { id, changes } = input as Input & { readonly changes?: Values };
	if (!changes)
		return { record: { ...initialsOf(schema), ...input, id }, sent: Object.keys(input) };
	const stored = yield* recordOf(aggregate(), id);
	return (
		stored && {
			record: { ...(mergedInto(schema.fields, stored, changes) as AnyRecord), id },
			sent: Object.keys(changes)
		}
	);
});

export const heldOf =
	(offering: Offering): StandingFor =>
	(person, input) =>
		Effect.gen(function* () {
			const { shown, holds, aggregate } = offering;
			const offers = Object.entries(offersIn(shown)).filter(([, { has }]) => has);
			const isSent = ({ sent }: Saved) =>
				offers.filter(([path, { follows = [] }]) =>
					[path.split('.')[0] ?? '', ...follows].some((field) => sent.includes(field))
				);
			const saved: Saved | undefined = yield* savedBy(offering, input);
			const asked = saved ? isSent(saved) : [];
			if (!saved || asked.length === 0) return NOTHING;
			const own =
				listedFor(shown) ??
				refuse(
					`offers of ${aggregate().aggregateName} asks other records, and no resource shows its own. Make one with Records.Resource`
				);
			yield* Effect.forEach(listedByOffers(own), openPlaces, { discard: true });
			const viewer = { person, holds: holds(person as never), now: 0 };
			const { id } = saved.record;
			const questions = asked.flatMap(([path, offer]) => {
				const relation = relationsOf(shown).find(({ field }) => field === path);
				if (!relation) return [];
				const target = listedOf(relation.relation(), path);
				return [...placesIn(path, saved.record).values()].flatMap(({ values, ids }) => {
					const { has } = fittingFor(viewer, { own, target }, offer, values);
					const { has: named } = askedWith(viewer, {}, has, { schema: shown, id });
					return ids.length === 0 || Object.keys(named).length === 0
						? []
						: [{ path, target, ids, named, followed: printFollowed(offer, values) }];
				});
			});
			const held = yield* Effect.forEach(
				questions,
				({ path, target, ids, named, followed }) =>
					Effect.gen(function* () {
						const rows = yield* openPlaces(target);
						const found = yield* Effect.forEach(Object.entries(named), ([name, other]) =>
							Effect.map(
								rows.all({
									where: { id: { in: ids } } as Where,
									asked: [{ where: { [name]: true } as never, has: { [name]: other } }]
								}),
								(among) => [name, among.map((record) => record.id)] as const
							)
						);
						return ids.map((id): Held => ({
							field: path,
							id,
							followed,
							has: Object.fromEntries(found.map(([name, among]) => [name, among.includes(id)]))
						}));
					}),
				{ concurrency: 4 }
			);
			return { ...NOTHING, held: held.flat() };
		});
