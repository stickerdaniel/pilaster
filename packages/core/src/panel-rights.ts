import { checkLensRights, isOwn } from './own-lens.ts';
import { checkRights, type AnyResource } from './resource.ts';

export const checkPanelRights = (resources: readonly AnyResource[]) => {
	for (const resource of resources) {
		checkRights(resource);
		for (const lens of resource.lenses.filter(isOwn)) checkLensRights(resource, lens);
	}
};
