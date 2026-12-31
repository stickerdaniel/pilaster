import {
	fieldsOfWhere,
	isOwn,
	ownFilterIn,
	whereOf,
	whereOfOther,
	wheresOf,
	type AnyResource,
	type Other,
	type Others,
	type RecordSchema,
	type Viewer
} from '#repo/core/internal';
import { endsBeside, listedBy, type Listed } from './origin.ts';
import { shownTo } from './references.ts';
import { closedWhere, type AnyRecord, type Where } from './sight.ts';
import type { Asked, Held, Related } from './store.ts';

type Chosen = readonly [name: string, values: readonly unknown[]];

const IN_USE = { archived: false } as Where;

const namesArchived = (where: object) => fieldsOfWhere(where).includes('archived');

interface Kept {
	readonly schema: RecordSchema;
	readonly id: string;
}

const heldFor = (viewer: Viewer, other: Other, but?: Kept): Held => {
	const { person, holds } = viewer;
	const listed = listedBy(other);
	const inner = whereOfOther(other, viewer);
	const isKept = but && but.id !== '' && listed.origin.sighted.schema === but.schema;
	const others = isKept ? [{ id: { notIn: [but.id] } }] : [];
	const inUse = listed.origin.archives && !namesArchived(inner) ? [IN_USE] : [];
	const relatedTo = (target: Listed): Related => ({
		table: target.shape.name,
		where: shownTo(() => holds, person, target) as Related['where']
	});
	const { table, where } = relatedTo(listed);
	return {
		table,
		through: other.through,
		where: { AND: [where, ...inUse, ...others, closedWhere(inner)] } as Held['where'],
		within: Object.fromEntries(
			endsBeside(listed, other.through).map(({ field, target }) => [field, relatedTo(target)])
		)
	};
};

export const askedWith = (
	viewer: Viewer,
	where: Where,
	has: Others,
	but?: Kept
): Asked<AnyRecord> => ({
	where: where as Asked<AnyRecord>['where'],
	has: Object.fromEntries(
		Object.entries(has).map(([name, other]) => [name, heldFor(viewer, other, but)])
	)
});

export const askedFor = (
	resource: AnyResource,
	viewer: Viewer,
	chosen: readonly Chosen[],
	keepsArchived: boolean
) => {
	const { lens } = resource;
	const narrowed =
		lens && !isOwn(lens) ? [askedWith(viewer, closedWhere(whereOf(lens, viewer)), lens.has)] : [];
	const own = chosen.flatMap(([name, values]) => {
		const filter = ownFilterIn(resource, name);
		return filter ? [{ wheres: wheresOf(filter, viewer, values), has: filter.has }] : [];
	});
	const decides = (wheres: readonly object[]) =>
		keepsArchived && !lens && wheres.some(namesArchived);
	const inSight = (wheres: readonly object[]): Where => ({
		OR: wheres.map((where) =>
			decides(wheres) && !namesArchived(where)
				? { AND: [closedWhere(where), IN_USE] }
				: closedWhere(where)
		)
	});
	return {
		asked: [...narrowed, ...own.map(({ wheres, has }) => askedWith(viewer, inSight(wheres), has))],
		keepsArchived: keepsArchived && !own.some(({ wheres }) => decides(wheres))
	};
};
