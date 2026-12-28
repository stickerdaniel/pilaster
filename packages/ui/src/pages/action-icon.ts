import {
	ArchiveIcon,
	ArchiveRestoreIcon,
	PencilIcon,
	Trash2Icon,
	type IconData
} from '#repo/components/internal';
import type { AnyAction } from '#repo/core/internal';

export const iconOf = (
	{ removes, archives, restores }: AnyAction,
	otherwise: IconData = PencilIcon
) => {
	if (removes) return Trash2Icon;
	if (archives) return ArchiveIcon;
	return restores ? ArchiveRestoreIcon : otherwise;
};
