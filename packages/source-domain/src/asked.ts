import {
	fieldsOfWhere,
	ownFilterIn,
	wheresOf,
	type AnyResource,
	type Viewer
} from '#repo/core/internal';
import { closedWhere, type Where } from './sight.ts';

type Chosen = readonly [name: string, values: readonly unknown[]];

const IN_USE = { archived: false } as Where;

const namesArchived = (where: object) => fieldsOfWhere(where).includes('archived');

export const askedFor = (
	resource: AnyResource,
	viewer: Viewer,
	chosen: readonly Chosen[],
	keepsArchived: boolean
) => {
	const asked = chosen.flatMap(([name, values]) => {
		const own = ownFilterIn(resource, name);
		return own ? [wheresOf(own, viewer, values)] : [];
	});
	const decides = (wheres: readonly object[]) =>
		keepsArchived && !resource.lens && wheres.some(namesArchived);
	return {
		wheres: asked.map((wheres): Where => ({
			OR: wheres.map((where) =>
				decides(wheres) && !namesArchived(where)
					? { AND: [closedWhere(where), IN_USE] }
					: closedWhere(where)
			)
		})),
		keepsArchived: keepsArchived && !asked.some(decides)
	};
};
