import type * as Domain from '@alchemy.run/domain';
import type { Progress } from '@alchemy.run/domain/Projection';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { deletedIn } from './deletion.ts';
import { listedFor } from './origin.ts';
import { openPlaces, sightedOf } from './reader.ts';
import { isShownTo } from './references.ts';
import { withheldFrom, type AnyRecord } from './sight.ts';
import { hostOf, NOTHING } from './standing-of.ts';
import type { Input, StandingFor, TakenSeen, Taking } from './standing.ts';
import {
	PilasterTaken,
	placeOf,
	printOf,
	printsIn,
	valuesSent,
	type Taken,
	type SoleField
} from './taken.ts';

type Values = Readonly<Record<string, unknown>>;
type Stored = AnyRecord & { readonly revision: number; readonly archived?: boolean };

interface Asked extends Pick<Taking, 'aggregate' | 'shown'> {
	readonly unique: SoleField;
	readonly print: string;
	readonly values: Values;
	readonly own: string;
}

export interface Holder {
	readonly id: string;
	readonly state: unknown;
	readonly record: Stored;
}

const PATIENCE = 3_000;

const full = new WeakSet<Progress>();
const patientUntil = new WeakMap<Progress, number>();

const isFull = (progress: Progress): Effect.Effect<boolean> =>
	Effect.gen(function* () {
		if (full.has(progress)) return true;
		if ((yield* progress.history).complete) {
			full.add(progress);
			return true;
		}
		const now = yield* Clock.currentTimeMillis;
		const until = patientUntil.get(progress) ?? now + PATIENCE;
		patientUntil.set(progress, until);
		if (now >= until) return false;
		yield* Effect.sleep('50 millis');
		return yield* isFull(progress);
	});

const recordIn = (state: unknown) =>
	deletedIn(state)
		? undefined
		: ((state as { readonly record?: Stored } | null)?.record ?? undefined);

export const seenBy = Effect.fnUntraced(function* ({
	aggregate,
	shown,
	unique,
	print,
	values,
	own
}: Asked) {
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
	const seen = { place, turn: claim.turn, beside, coming, isFilling: false };
	const holder = holders.find(({ record }) => isHeldBy(record));
	const listed = listedFor(shown);
	if (holder || coming !== undefined || !listed) return { ...seen, holder };

	if (!(yield* isFull(yield* listed.rows.Progress as Context.Key<never, Progress>))) {
		const record = recordIn((yield* read(own)).state);
		return { ...seen, holder, isFilling: !(record && isHeldBy(record)) };
	}
	const rows = yield* openPlaces(listed);
	const alike = yield* rows.all({
		where: {},
		alike: { [unique.field]: values[unique.field] as never }
	});
	for (const row of alike.filter((row) => row.id !== own && isHeldBy(row))) {
		const { id, state } = yield* read(row.id);
		const record = recordIn(state);
		if (record && isHeldBy(record)) return { ...seen, holder: { id, state, record } };
	}
	return { ...seen, holder };
});

export const takenOf =
	({ unique, ...asked }: Taking, command?: Domain.Command.Any): StandingFor =>
	(person, input: Input) =>
		Effect.gen(function* () {
			const values = command ? valuesSent(command, input) : ((input['changes'] ?? input) as Values);
			const listed = listedFor(asked.shown);
			const isSeen = ({ state, record }: Holder, { field }: SoleField) =>
				listed !== undefined &&
				isShownTo(asked.holds, person, listed, state) &&
				!withheldFrom(sightedOf(listed), person as never, record as never).includes(field);
			const refusalOf = (
				each: SoleField,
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
						seenBy({ ...asked, unique: each, print, values, own: input.id }),
						(seen): TakenSeen => ({
							place: seen.place,
							turn: seen.turn,
							beside: seen.beside,
							refusal: refusalOf(each, seen)
						})
					),
				{ concurrency: 4 }
			);
			return { ...NOTHING, taken };
		});
