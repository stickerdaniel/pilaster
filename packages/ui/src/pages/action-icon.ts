import { ArchiveIcon, PencilIcon, Trash2Icon, type IconData } from '#repo/components/internal';
import type { AnyAction } from '#repo/core/internal';

export const iconOf = ({ removes, archives }: AnyAction, otherwise: IconData = PencilIcon) => {
	if (removes) return Trash2Icon;
	return archives ? ArchiveIcon : otherwise;
};
