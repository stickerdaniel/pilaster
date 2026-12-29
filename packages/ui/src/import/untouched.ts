import { unguarded } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import { cellsIn } from '../pages/cell-text.ts';

const written = (cell: string) => unguarded(cell.slice(1, -1).replaceAll('""', '"'));

export const isUntouched = (
	field: AnyBoundField,
	cell: string,
	today: { readonly value: unknown; readonly label: string | undefined }
) =>
	[false, true].some((hasComma) =>
		cellsIn(field, today, hasComma).some((each) => written(each) === unguarded(cell))
	);
