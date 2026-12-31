import { matches } from '@alchemy.run/domain/Filter';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import {
	conditionOf,
	fieldsOfPart,
	fieldsOfWhere,
	idsIn,
	leadingTo,
	mayNarrow,
	offersIn,
	ownerOf,
	partsHeldIn,
	partsIn,
	pathOf,
	pathOfPart,
	relationsOf,
	useIn,
	type Offer,
	type RecordSchema
} from '#repo/core/internal';
import type { Actor } from './flat.ts';
import type { Holds } from './named.ts';
import { ownIn } from './offers.ts';
import { listedOf, type Listed } from './origin.ts';
import { shownTo } from './references.ts';
import { ReferenceRefused } from './refusals.ts';
import {
	closedWhere,
	nothing,
	withheldFrom,
	type AnyRecord,
	type AnySighted,
	type Where
} from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

export const fittingFor = (
	person: unknown,
	target: Listed,
	offer: Offer,
	values: Values
): Where => {
	const asked = conditionOf(offer, values);
	if (asked === undefined) return nothing;
	const where = closedWhere(asked);
	return mayNarrow(target.resource(), person, fieldsOfWhere(where)) ? where : nothing;
};

export const followedFrom = (schema: RecordSchema, path: string, sent: Values): Values => {
	const [list = '', inner] = path.split('.');
	const parts = inner === undefined ? undefined : partsIn(schema.fields[list]);
	const fields = parts ? fieldsOfPart(parts) : schema.fields;
	const read = (field: string, value: unknown) =>
		field === 'id'
			? Option.liftPredicate((id: unknown) => typeof id === 'string')(value)
			: Option.liftPredicate(Schema.is(Schema.toType(ownIn(fields, field) ?? Schema.Never)))(value);
	return Object.fromEntries(
		Object.entries(sent).flatMap(([field, value]) =>
			Option.match(read(field, value), { onNone: () => [], onSome: (known) => [[field, known]] })
		)
	);
};

export const sentAlong = (
	shown: RecordSchema,
	sent: readonly string[],
	stored: Values,
	edited: Values
) => {
	const isSame = (field: string) => Equal.equals(stored[field], edited[field]);
	const moved = sent.filter((field) => !isSame(field));
	const isAlong = (field: string) => sent.includes(field) && isSame(field);
	return [
		...Object.entries(offersIn(shown)).flatMap(([field, { follows = [] }]) =>
			isAlong(field) && follows.some((each) => moved.includes(each)) ? [field] : []
		),
		...Object.keys(useIn(shown).when).filter(
			(field) => isAlong(field) && leadingTo(shown, field, moved).length > 0
		)
	];
};

interface Place {
	readonly at: (field: string) => string;
	readonly values: Values;
	readonly ids: readonly string[];
}

const namedAt = (value: unknown) =>
	(typeof value === 'string' ? [value] : idsIn(value)).filter((id) => id !== '');

const placesIn = (path: string, record: Values): ReadonlyMap<string, Place> => {
	const [list = '', inner] = path.split('.');
	if (inner === undefined)
		return new Map([['', { at: (field) => field, values: record, ids: namedAt(record[path]) }]]);
	return new Map(
		partsHeldIn(record[list]).map((part) => [
			part.id,
			{
				at: (field) => pathOf(pathOfPart(list, part.id), field),
				values: part,
				ids: namedAt(part[inner])
			}
		])
	);
};

export const fitsWith = ({
	guarded,
	shown,
	holds,
	mayOpen
}: {
	readonly guarded: AnySighted;
	readonly shown: RecordSchema;
	readonly holds: Holds;
	readonly mayOpen: (person: Actor) => boolean;
}) => {
	const relations = new Map(relationsOf(shown).map((relation) => [relation.field, relation]));

	return (
		person: unknown,
		edited: AnyRecord,
		stored: AnyRecord | undefined,
		stateOf: (path: string, id: string) => Option.Option<unknown>
	) => {
		const refused = Object.entries(offersIn(shown)).flatMap(([path, offer]) => {
			const { follows = [] } = offer;
			const relation = relations.get(path);
			if (!relation) return [];
			const former = stored ? placesIn(path, stored) : new Map<string, Place>();
			return [...placesIn(path, edited)].flatMap(([key, { at, values, ids }]) => {
				const before = former.get(key);
				const hasMoved =
					before !== undefined &&
					follows.some((field) => !Equal.equals(before.values[field], values[field]));
				const isHeld = (id: string) => before?.ids.includes(id) === true;
				const asked = hasMoved ? ids : ids.filter((id) => !isHeld(id));
				if (asked.length === 0) return [];
				const target = listedOf(relation.relation(), path);
				const where: Where = {
					AND: [shownTo(holds, person, target), fittingFor(person, target, offer, values)]
				};
				const field = at(path.split('.').at(-1) ?? path);
				const told = (id: string, sent: boolean) => [
					{ field, id, unfit: { follows: follows.map(at), sent } }
				];
				return asked.flatMap((id) =>
					Option.match(stateOf(path, id), {
						onNone: () => (isHeld(id) ? told(id, false) : []),
						onSome: (state) => {
							const record = target.origin.storedIn(state);
							return record !== null && matches(where, record) ? [] : told(id, true);
						}
					})
				);
			});
		});
		if (refused.length === 0) return Effect.void;
		const withheld = mayOpen(person as Actor)
			? [edited, ...(stored ? [stored] : [])].flatMap((record) =>
					withheldFrom(guarded, person, record)
				)
			: Object.keys(shown.fields);
		const isKnown = (field: string) => !withheld.includes(ownerOf(shown.fields, field));
		return new ReferenceRefused({
			chosen: refused.map((each) =>
				each.unfit.sent || isKnown(each.field) ? each : { ...each, field: '', id: '' }
			)
		});
	};
};
