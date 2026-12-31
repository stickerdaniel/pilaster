import { matches } from '@alchemy.run/domain/Filter';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import { mergedInto, offersIn, passedIn, refuse, relationsOf, useIn } from '#repo/core/internal';
import { askedWith } from './asked.ts';
import { fittingFor, placesIn, printFollowed, sentAlong } from './fitting.ts';
import { initialsOf, unsentIn } from './flat.ts';
import { listedByOffers, listedFor, listedOf } from './origin.ts';
import { referenceIn } from './path.ts';
import { openPlaces } from './reader.ts';
import { isShownTo } from './references.ts';
import type { AnyRecord, Where } from './sight.ts';
import { hostOf, NOTHING, recordOf } from './standing-of.ts';
import type { Held, Input, Offering, StandingFor } from './standing.ts';
import { copyingWith, type Sources } from './using.ts';

type Values = Readonly<Record<string, unknown>>;

interface Saved {
	readonly record: Values & { readonly id: string };
	readonly stored?: AnyRecord;
}

const broughtTo = Effect.fnUntraced(function* (
	{ shown, holds }: Offering,
	person: unknown,
	sent: readonly Values[]
) {
	const sources = new Set(Object.values(useIn(shown).derives).map(referenceIn));
	const read = yield* Effect.forEach(
		relationsOf(shown).filter(({ field }) => sources.has(field)),
		({ field, relation }) =>
			Effect.gen(function* () {
				const target = listedOf(relation(), field);
				const host = yield* hostOf(target.origin.aggregate);
				const ids = sent.flatMap(({ [field]: id }) =>
					typeof id === 'string' && id !== '' ? [id] : []
				);
				const states = yield* Effect.forEach(
					[...new Set(ids)],
					(id) =>
						Effect.map(host.get(id), (state) => {
							const isShown = isShownTo(holds, person, target, state);
							return [id, isShown ? target.origin.storedIn(state) : null] as const;
						}),
					{ concurrency: 8 }
				);
				return [field, new Map<string, Values | null>(states)] as const;
			})
	);
	const found = new Map(read);
	return ((reference, id) => found.get(reference)?.get(id)) satisfies Sources['brought'];
});

const savedBy = Effect.fnUntraced(function* (offering: Offering, person: unknown, input: Input) {
	const { aggregate, schema, shown, made = (input: Input) => [input] } = offering;
	const copying = copyingWith(shown);
	const { id, changes } = input as Input & { readonly changes?: Values };
	const all = changes ? [changes] : made(input);
	const brought = yield* broughtTo(offering, person, all);
	const edited = (values: Values, before: Values, sent: Values, stored: AnyRecord | null) => {
		const asked = { ...values, ...mergedInto(schema.fields, before, sent) } as AnyRecord;
		const along = stored ? sentAlong(shown, Object.keys(sent), stored, asked) : [];
		const named = Object.keys(sent).filter((field) => !along.includes(field));
		return passedIn(shown, asked, stored, copying(stored, { brought, named }).copyOf).finished;
	};
	if (!changes) {
		const [unsent, initials] = [unsentIn(schema, useIn(shown).when), initialsOf(schema)];
		return made(input).map((each): Saved => ({
			record: { ...edited(unsent, initials, each, null), id: each.id }
		}));
	}
	const stored = yield* recordOf(aggregate(), id);
	return stored
		? [{ stored, record: { ...edited(stored, stored, changes, stored), id } } satisfies Saved]
		: [];
});

const namesIn = (path: string, record: Values, id: string) =>
	[...placesIn(path, record).values()].some(({ ids }) => ids.includes(id));

export const heldOf =
	(offering: Offering): StandingFor =>
	(person, input) =>
		Effect.gen(function* () {
			const { shown, holds, aggregate } = offering;
			const offers = Object.entries(offersIn(shown)).filter(([, { has }]) => has);
			const askedBy = ({ record, stored }: Saved) =>
				offers.filter(([path, { follows = [] }]) =>
					[path.split('.')[0] ?? '', ...follows].some(
						(field) => !stored || !Equal.equals(stored[field], record[field])
					)
				);
			const saved = yield* savedBy(offering, person, input);
			if (saved.every((each) => askedBy(each).length === 0)) return NOTHING;
			const own =
				listedFor(shown) ??
				refuse(
					`offers of ${aggregate().aggregateName} asks other records, and no resource shows its own. Make one with Records.Resource`
				);
			yield* Effect.forEach(listedByOffers(own), openPlaces, { discard: true });
			const viewer = { person, holds: holds(person as never), now: 0 };
			const questions = saved.flatMap((each, at) => {
				const { record } = each;
				const before = saved.slice(0, at);
				return askedBy(each).flatMap(([path, offer]) => {
					const relation = relationsOf(shown).find(({ field }) => field === path);
					if (!relation) return [];
					const target = listedOf(relation.relation(), path);
					return [...placesIn(path, record).values()].flatMap(({ values, ids }) => {
						const { has } = fittingFor(viewer, { own, target }, offer, values);
						const { has: named } = askedWith(viewer, {}, has, { schema: shown, id: record.id });
						const followed = printFollowed(offer, values);
						return ids.length === 0 || Object.keys(named).length === 0
							? []
							: [{ record, before, path, target, ids, named, followed }];
					});
				});
			});
			const held = yield* Effect.forEach(
				questions,
				({ record, before, path, target, ids, named, followed }) =>
					Effect.gen(function* () {
						const rows = yield* openPlaces(target);
						const found = yield* Effect.forEach(Object.entries(named), ([name, other]) =>
							Effect.map(
								rows.all({
									where: { id: { in: ids } } as Where,
									asked: [{ where: { [name]: true } as never, has: { [name]: other } }]
								}),
								(among) => {
									const beside = before.filter(
										(each) =>
											other.table === own.shape.name && matches(other.where as never, each.record)
									);
									return [
										name,
										ids.filter(
											(id) =>
												among.some((found) => found.id === id) ||
												beside.some((each) => namesIn(other.through, each.record, id))
										)
									] as const;
								}
							)
						);
						return ids.map((id): Held => ({
							record: record.id,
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
