import type * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { CHECKED, LIST_PLACE, refuse, relationsOf, type RecordSchema } from '#repo/core/internal';
import { snapshotOf, type Flat } from './flat.ts';
import { eventOf } from './generated.ts';
import { placeAt } from './places.ts';

export type Ordered<F extends string = string> = true | { readonly within: F };

type AnyRecord = { readonly id: string } & { readonly [field in string]?: unknown };

interface Envelope {
	readonly at: DateTime.DateTime;
}

const PlaceWithin = Schema.Struct({ at: Schema.String, within: Schema.NullOr(Schema.String) });
type PlaceWithin = typeof PlaceWithin.Type;

export const Place = Schema.NullOr(PlaceWithin).pipe(
	Schema.withDecodingDefaultKey(Effect.succeed(null))
);

export const placeIn = (
	within: string | null,
	{ place }: { readonly place?: PlaceWithin | null }
) => (place?.within === within ? place.at : null);

const withinMistake = (name: string, within: string) =>
	`${name} is ordered within ${within}, which has to refer to one other record. Name a field with refersTo, or give ordered: true`;

const checkPlaces = (name: string, schema: RecordSchema, ordered: Ordered) => {
	if (LIST_PLACE in schema.fields)
		refuse(`${name} is ordered and keeps places in ${LIST_PLACE}. Give your field another name`);
	if (ordered === true) return;
	const { within } = ordered;
	const one = relationsOf(schema).find(
		({ input, inner, isList }) => input === within && inner === undefined && !isList
	);
	if (!one) refuse(withinMistake(name, within));
};

export const withinOf = (name: string, schema: RecordSchema, ordered: Ordered) => {
	if (CHECKED) checkPlaces(name, schema, ordered);
	return ordered === true ? null : ordered.within;
};

export const reorderedOf = <const N extends string, S extends RecordSchema>(
	name: N,
	schema: S & Flat<S>
) =>
	eventOf(`${name}Reordered` as `${N}Reordered`, {
		...snapshotOf<S>(schema),
		place: Schema.String
	});

export interface Ordering {
	readonly within: string | null;
	readonly Reordered: Domain.Event.Any;
}

interface Placed {
	readonly place: PlaceWithin | null;
}

export const placeAfter = (
	{ within, Reordered }: Ordering,
	before: { readonly record: AnyRecord; readonly place: string | null } | null,
	event: { readonly _tag: string; readonly record?: AnyRecord; readonly place?: string },
	{ at }: Envelope
): string | null => {
	const { record, place = null } = event;
	if (event._tag === Reordered.tag) return place;
	if (!record) return before?.place ?? null;
	const isElsewhere = within !== null && before?.record[within] !== record[within];
	return before === null || isElsewhere
		? placeAt(DateTime.toEpochMillis(at), record.id)
		: before.place;
};

export const withPlace =
	<Before extends object | null, Event extends { readonly record: AnyRecord }, After>(
		ordering: Ordering,
		evolve: (before: Before, event: Event, envelope: Envelope) => After
	) =>
	(before: Before, event: Event, envelope: Envelope): After & Placed => {
		const { within } = ordering;
		const held = before && 'record' in before ? (before as unknown as Placed & Event) : null;
		const at = placeAfter(
			ordering,
			held && { record: held.record, place: placeIn(within, held) },
			event as never,
			envelope
		);
		return { ...evolve(before, event, envelope), place: at === null ? null : { at, within } };
	};
