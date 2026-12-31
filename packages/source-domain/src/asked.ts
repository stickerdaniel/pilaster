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
	const opensArchive = keepsArchived && !resource.lens && asked.flat().some(namesArchived);
	const each = (where: object): Where =>
		opensArchive && !namesArchived(where)
			? { AND: [closedWhere(where), IN_USE] }
			: closedWhere(where);
	return {
		wheres: asked.map((wheres): Where => ({ OR: wheres.map(each) })),
		keepsArchived: keepsArchived && !opensArchive
	};
};
