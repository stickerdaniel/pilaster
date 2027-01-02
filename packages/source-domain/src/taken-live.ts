import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Struct from 'effect/Struct';
import { hasDefault, initialOf } from '#repo/core/internal';
import { deletedIn } from './deletion.ts';
import { isFull, PATIENCE } from './full-live.ts';
import { guardOf } from './guard.ts';
import { listedFor } from './origin.ts';
import { openPlaces, sightedOf } from './reader.ts';
import { isShownTo } from './references.ts';
import { withheldFrom, type AnyRecord } from './sight.ts';
import { hostOf, NOTHING, recordOf } from './standing-of.ts';
import type { Input, Sending, StandingFor, TakenSeen, Taking } from './standing.ts';
import { commandWith } from './strict.ts';
import {
	PilasterTaken,
	placeOf,
	printOf,
	printsIn,
	valuesSent,
	type Taken,
	type Sole
} from './taken.ts';

type Values = Readonly<Record<string, unknown>>;
type Stored = AnyRecord & { readonly revision: number; readonly archived?: boolean };

interface Asked extends Pick<Taking, 'aggregate' | 'shown'> {
	readonly unique: Sole;
	readonly print: string;
	readonly record: Values & { readonly id: string };
	readonly patience?: Effect.Effect<number>;
}

export interface Holder {
	readonly id: string;
	readonly state: unknown;
	readonly record: Stored;
}

const recordIn = (state: unknown) =>
	deletedIn(state)
		? undefined
		: ((state as { readonly record?: Stored } | null)?.record ?? undefined);

export const seenBy = Effect.fnUntraced(function* ({
	aggregate,
	shown,
	unique,
	print,
	record,
	patience
}: Asked) {
	const own = record.id;
	const { aggregateName } = aggregate();
	const place = placeOf(aggregateName, unique, print);
	const claim = (yield* (yield* hostOf(PilasterTaken)).get(place)) as Taken;
	const host = yield* hostOf(aggregate());
	const read = (id: string) => Effect.map(host.get(id), (state) => ({ id, state }));

	const claimed = yield* Effect.forEach(
		claim.by.filter((id) => id !== own),
		read,
		{ concurrency: 8 }
	);
	const now = yield* Clock.currentTimeMillis;
	const last = claimed.find(({ id }) => id === claim.by.at(-1));
	const isUnderway =
		last !== undefined &&
		!deletedIn(last.state) &&
		(recordIn(last.state)?.revision ?? 0) < claim.revision &&
		(claim.until === null || now < claim.until);
	const coming = isUnderway ? last.id : undefined;

	const holders = claimed.flatMap(({ id, state }): readonly Holder[] => {
		const record = recordIn(state);
		return record ? [{ id, state, record }] : [];
	});
	const isHeldBy = (record: Values) => printOf(unique, record) === print;
	const beside = holders.flatMap(({ id, record }) => {
		const other = printOf(unique, record);
		return other !== undefined && other !== print && placeOf(aggregateName, unique, other) === place
			? [id]
			: [];
	});
	const { turn, ...former } = claim;
	const seen = { unique, place, turn, former, beside, coming, isFilling: false };
	const holder = holders.find(({ record }) => isHeldBy(record));
	const listed = listedFor(shown);
	if (holder || coming !== undefined || !listed) return { ...seen, holder };

	if (!(yield* isFull(listed, patience))) return { ...seen, holder, isFilling: true };
	const rows = yield* openPlaces(listed);
	const alike = yield* rows.all({
		where: {},
		alike: Struct.pick(record, unique.fields) as never
	});
	for (const row of alike.filter((row) => row.id !== own && isHeldBy(row))) {
		const { id, state } = yield* read(row.id);
		const record = recordIn(state);
		if (record && isHeldBy(record)) return { ...seen, holder: { id, state, record } };
	}
	return { ...seen, holder };
});

const madeFor = ({ schema, unique }: Taking, input: Input): Values =>
	Object.fromEntries(
		unique
			.flatMap(({ fields }) => fields)
			.flatMap((field) => {
				const held = schema.fields[field];
				return held && hasDefault(held) && input[field] === undefined
					? [[field, initialOf(held)]]
					: [];
			})
	);

const unsentIn = (unique: readonly Sole[], sent: Values) => {
	const isSent = (field: string) => sent[field] !== undefined;
	const among = unique.flatMap(({ fields }) => (fields.some(isSent) ? fields : []));
	return among.filter((field) => !isSent(field));
};

const sentWith = (sending: Sending, input: Input): Values => {
	if (sending === 'create') return input;
	return sending === 'update' ? (input['changes'] as Values) : valuesSent(sending, input);
};

export const takenOf =
	({ unique, ...asked }: Taking, sending: Sending): StandingFor =>
	(person, input: Input) =>
		Effect.gen(function* () {
			const made = sending === 'create' ? madeFor({ ...asked, unique }, input) : {};
			Object.assign(commandWith(input), made);
			const sent = sentWith(sending, input);
			const stored = yield* Effect.cached(
				sending === 'create'
					? Effect.succeed(null)
					: Effect.map(recordOf(asked.aggregate(), input.id), (record) => record ?? null)
			);
			const unsent = sending === 'update' ? unsentIn(unique, sent) : [];
			const held: Values = (unsent.length > 0 && (yield* stored)) || {};
			const values = { ...Struct.pick(held, unsent), ...sent, ...made };
			const listed = listedFor(asked.shown);
			const patience = Effect.gen(function* () {
				if (!listed) return PATIENCE;
				return yield* Effect.match(guardOf(sightedOf(listed)).sets(person, yield* stored, sent), {
					onFailure: () => 0,
					onSuccess: () => PATIENCE
				});
			});
			const isSeen = ({ state, record }: Holder, { fields }: Sole) =>
				listed !== undefined &&
				isShownTo(asked.holds, person, listed, state) &&
				!withheldFrom(sightedOf(listed), person as never, record as never).some((field) =>
					fields.includes(field)
				);
			const refusalOf = (
				each: Sole,
				{ holder, coming, isFilling }: Effect.Success<ReturnType<typeof seenBy>>
			): TakenSeen['refusal'] => {
				if (holder && isSeen(holder, each))
					return { id: holder.id, ...(holder.record.archived && { reason: 'archived' }) };
				if (isFilling) return { id: '', reason: 'filling' };
				return holder || coming !== undefined ? { id: '' } : null;
			};
			const taken = yield* Effect.forEach(
				printsIn(unique, values),
				({ unique: each, print }) =>
					Effect.map(
						seenBy({
							...asked,
							unique: each,
							print,
							record: { ...values, id: input.id },
							patience
						}),
						(seen): TakenSeen => ({
							place: seen.place,
							turn: seen.turn,
							beside: seen.beside,
							refusal: refusalOf(each, seen)
						})
					),
				{ concurrency: 4 }
			);
			if (sending === 'update')
				Object.assign(commandWith(input), { places: taken.map(({ place }) => place) });
			return { ...NOTHING, taken, made: Object.keys(made) };
		});
