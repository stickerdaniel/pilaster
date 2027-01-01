import { matches } from '@alchemy.run/domain/Filter';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import {
	besideIn,
	conditionOf,
	fieldsOfPart,
	idsIn,
	leadingTo,
	offersIn,
	ownerOf,
	partsHeldIn,
	partsIn,
	pathOf,
	pathOfPart,
	readsHidden,
	refuse,
	relationsOf,
	useIn,
	type Offer,
	type Others,
	type RecordSchema,
	type Viewer
} from '#repo/core/internal';
import type { Actor } from './flat.ts';
import type { Holds } from './named.ts';
import { ownIn } from './offers.ts';
import { endsBeside, listedFor, listedOf, offeredBy, type Listed } from './origin.ts';
import { shownTo } from './references.ts';
import { ReferenceRefused } from './refusals.ts';
import type { Held } from './standing.ts';
import {
	closedWhere,
	nothing,
	withheldFrom,
	type AnyRecord,
	type AnySighted,
	type Where
} from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

export interface Fitting {
	readonly where: Where;
	readonly has: Others;
}

const NONE_FITS: Fitting = { where: nothing, has: {} };

const othersIn = (own: Listed, { follows, has = {} }: Offer, values: Values): Others =>
	Object.fromEntries(
		Object.entries(has).map(([name, other]) => {
			const { through, where } = other;
			const listed = offeredBy(own, other);
			return [
				name,
				{
					through,
					where: where && (() => conditionOf({ follows, where }, values) ?? nothing),
					of: () => listed.resource(),
					ends: () => endsBeside(listed, through).map(({ target }) => target.resource())
				}
			];
		})
	);

export const fittingFor = (
	viewer: Viewer,
	{ own, target }: { readonly own: Listed; readonly target: Listed },
	offer: Offer,
	values: Values
): Fitting => {
	const asked = conditionOf(offer, values);
	if (asked === undefined) return NONE_FITS;
	const where = closedWhere(asked);
	const has = othersIn(own, offer, values);
	return readsHidden(target.resource(), viewer, { wheres: [where], has })
		? NONE_FITS
		: { where, has };
};

export const printFollowed = ({ follows = [] }: Offer, values: Values) =>
	JSON.stringify(follows.map((field) => values[field]));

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
		),
		...besideIn(shown, moved).filter(isAlong)
	];
};

export interface Place {
	readonly at: (field: string) => string;
	readonly values: Values;
	readonly ids: readonly string[];
}

const namedAt = (value: unknown) =>
	(typeof value === 'string' ? [value] : idsIn(value)).filter((id) => id !== '');

export const placesIn = (path: string, record: Values): ReadonlyMap<string, Place> => {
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
	name,
	guarded,
	shown,
	holds,
	mayOpen
}: {
	readonly name: string;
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
		stateOf: (path: string, id: string) => Option.Option<unknown>,
		held: readonly Held[] | undefined
	) => {
		const viewer = { person, holds: holds(person as never), now: 0 };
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
				const own = listedFor(shown) ?? target;
				const fitting = fittingFor(viewer, { own, target }, offer, values);
				const where: Where = { AND: [shownTo(holds, person, target), fitting.where] };
				const names = Object.keys(fitting.has);
				const followed = printFollowed(offer, values);
				const answerFor = (id: string) =>
					names.length === 0
						? {}
						: (
								held ??
								refuse(
									`offers of ${name} has ${path} with has, and nobody read the other records. Provide Standings, or send the command through the Api of the model`
								)
							).find(
								(each) =>
									each.record === edited.id &&
									each.field === path &&
									each.id === id &&
									each.followed === followed
							)?.has;
				const field = at(path.split('.').at(-1) ?? path);
				const told = (id: string, sent: boolean) => [
					{ field, id, unfit: { follows: follows.map(at), sent } }
				];
				return asked.flatMap((id) =>
					Option.match(stateOf(path, id), {
						onNone: () => (isHeld(id) ? told(id, false) : []),
						onSome: (state) => {
							const record = target.origin.storedIn(state);
							const answer = answerFor(id);
							return record !== null && answer && matches(where, { ...record, ...answer })
								? []
								: told(id, true);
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
