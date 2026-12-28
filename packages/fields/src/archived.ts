import { Badge } from '#repo/components/internal';
import { boolean } from './boolean.ts';
import { FilterSelect } from './filter-select.ts';
import type { FieldType } from './type.ts';

const KEPT = 'Active';
const ARCHIVED = 'Archived';

const wordOf = (value: boolean) => (value ? ARCHIVED : KEPT);

const draw: FieldType<boolean>['cell'] = (h, { value }) =>
	Badge(h, { variant: 'secondary' }).children(wordOf(value));

export const archived: FieldType<boolean> = {
	...boolean,
	cell: draw,
	display: draw,
	text: ({ value }) => wordOf(value),
	filter: (h, { values, ...filtered }) =>
		FilterSelect(
			h,
			{ ...filtered, values: values.includes(true) ? values : [] },
			{
				any: KEPT,
				items: [{ value: true, label: ARCHIVED }],
				nameOf: (values) => values.map((value) => wordOf(value === true)).join(', ')
			}
		)
};
