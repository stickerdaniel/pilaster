import { Badge } from '#repo/components/internal';
import { boolean } from './boolean.ts';
import type { FieldType } from './type.ts';

const wordOf = (value: boolean) => (value ? 'Archived' : 'Active');

const draw: FieldType<boolean>['cell'] = (h, { value }) =>
	Badge(h, { variant: 'secondary' }).children(wordOf(value));

export const archived: FieldType<boolean> = {
	...boolean,
	cell: draw,
	display: draw,
	text: ({ value }) => wordOf(value)
};
