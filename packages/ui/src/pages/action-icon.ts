import {
	ArchiveIcon,
	CopyIcon,
	PencilIcon,
	Trash2Icon,
	type IconData
} from '#repo/components/internal';
import { DUPLICATE, type AnyAction } from '#repo/core/internal';

export const iconOf = (
	{ actionName, removes, archives }: AnyAction,
	otherwise: IconData = PencilIcon
) => {
	if (removes) return Trash2Icon;
	if (actionName === DUPLICATE) return CopyIcon;
	return archives ? ArchiveIcon : otherwise;
};
