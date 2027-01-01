import type * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import { deletedIn } from './deletion.ts';
import { listedFor } from './origin.ts';
import { positionOf } from './paging.ts';
import { openPlaces, sightedOf } from './reader.ts';
import { isShownTo } from './references.ts';
import { withheldFrom, type AnyRecord } from './sight.ts';
import { hostOf, NOTHING } from './standing-of.ts';
import type { Input, StandingFor, TakenSeen, Taking } from './standing.ts';
import {
	PilasterTaken,
	placeOf,
	printOf,
	valuesSent,
	type Taken,
	type UniqueRule
} from './taken.ts';

interface Held {
	readonly record: AnyRecord & { readonly archived?: boolean };
}

const MOST_ALIKE = 50;

export const seenBy = Effect.fnUntraced(function* (
	{ aggregate, shown, rule }: Omit<Taking, 'rules'> & { readonly rule: UniqueRule },
	print: string,
	values: Readonly<Record<string, unknown>>,
	own: string
) {
	const { aggregateName } = aggregate();
	const place = placeOf(aggregateName, rule, print);
	const { turn, by, until } = (yield* (yield* hostOf(PilasterTaken)).get(place)) as Taken;
	const host = yield* hostOf(aggregate());
	const listed = listedFor(shown);
	const rows = listed
		? yield* (yield* openPlaces(listed)).all({
				where: {},
				same: Object.fromEntries(
					rule.fields.map((field) => [field, positionOf(values[field] as never, '').value])
				),
				most: MOST_ALIKE
			})
		: [];
	const ids = [...new Set([...by, ...rows.map(({ id }) => id)])].filter((id) => id !== own);
	const states = yield* Effect.forEach(
		ids,
		(id) => Effect.map(host.get(id), (state) => ({ id, state })),
		{ concurrency: 8 }
	);
	const held = states.flatMap(({ id, state }) => {
		const record = deletedIn(state) ? undefined : (state as Partial<Held> | null)?.record;
		const found = record && printOf(rule, record);
		return found !== undefined && placeOf(aggregateName, rule, found) === place
			? [{ id, state, record, isSame: found === print }]
			: [];
	});
	const holder = held.find(({ isSame }) => isSame);
	return {
		place,
		turn,
		beside: held.flatMap(({ id, isSame }) => (isSame ? [] : [id])),
		holder,
		until: until !== undefined && !by.includes(own) ? until : null
	};
});

export const takenOf =
	({ rules, ...asked }: Taking, command?: Domain.Command.Any): StandingFor =>
	(person, input: Input) =>
		Effect.gen(function* () {
			const values = command
				? valuesSent(command, input)
				: ((input['changes'] ?? input) as Readonly<Record<string, unknown>>);
			const listed = listedFor(asked.shown);
			const taken = yield* Effect.forEach(
				rules.flatMap((rule) => {
					const print = printOf(rule, values);
					return print === undefined ? [] : [{ rule, print }];
				}),
				({ rule, print }) =>
					Effect.map(
						seenBy({ ...asked, rule }, print, values, input.id),
						({ holder, ...seen }): TakenSeen => {
							const isSeen =
								holder !== undefined &&
								listed !== undefined &&
								isShownTo(asked.holds, person, listed, holder.state) &&
								!withheldFrom(sightedOf(listed), person as never, holder.record as never).some(
									(field) => rule.fields.includes(field)
								);
							return {
								...seen,
								holder: holder
									? {
											id: isSeen ? holder.id : '',
											archived: isSeen && holder.record?.archived === true
										}
									: null
							};
						}
					),
				{ concurrency: 4 }
			);
			return { ...NOTHING, taken };
		});
