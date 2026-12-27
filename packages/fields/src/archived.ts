import { Badge, Select } from '#repo/components/internal';
import { boolean } from './boolean.ts';
import { ANY } from './parts.ts';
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
	filter: (h, { field, value, onPick }) =>
		Select(h, {
			key: field.id,
			props: {
				label: field.title,
				items: [
					{ value: ANY, label: KEPT },
					{ value: 'true', label: ARCHIVED }
				],
				value: value === true ? 'true' : ANY,
				size: 'default',
				side: 'bottom'
			},
			onEmit: { Picked: ({ value }) => onPick(value === ANY ? undefined : true) }
		})
};
