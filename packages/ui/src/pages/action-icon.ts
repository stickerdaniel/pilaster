import {
	ArchiveIcon,
	CopyIcon,
	PencilIcon,
	Trash2Icon,
	type IconData
} from '#repo/components/internal';
import type { AnyAction } from '#repo/core/internal';
import type { Kit } from './kit.ts';

export const iconOf = (
	{ isCopy }: Pick<Kit, 'isCopy'>,
	{ actionName, removes, archives }: AnyAction,
	otherwise: IconData = PencilIcon
) => {
	if (removes) return Trash2Icon;
	if (isCopy(actionName)) return CopyIcon;
	return archives ? ArchiveIcon : otherwise;
};
