import { Badge, Skeleton } from '#repo/components/internal';
import { labelOf } from '#repo/core/internal';
import { choice } from './choice.ts';
import type { FieldType } from './type.ts';

const draw: FieldType<string>['cell'] = (h, { field, value }) =>
	Badge(h, { variant: field.variants[value] ?? 'secondary' }).children(labelOf(field, value));

export const badge: FieldType<string> = {
	...choice,
	width: 110,
	skeleton: (h) => Skeleton(h, { class: 'h-5 w-20 rounded-4xl' }),
	cell: draw,
	display: draw
};
