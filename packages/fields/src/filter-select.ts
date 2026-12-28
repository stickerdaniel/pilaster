import type { Html } from 'effect/ui/html';
import { Select } from '#repo/components/internal';
import { ANY } from './parts.ts';
import type { Filtered } from './type.ts';

const TOGETHER = '**';

export const FilterSelect = <Msg, Value>(
	h: Html.H<Msg>,
	{ field, values, onPick }: Filtered<Msg, Value>,
	{
		any,
		items,
		nameOf
	}: {
		readonly any: string;
		readonly items: ReadonlyArray<{
			readonly value: Value & (string | boolean);
			readonly label: string;
		}>;
		readonly nameOf: (values: ReadonlyArray<Value | null>) => string;
	}
) => {
	const [first, ...others] = values;
	const only = others.length === 0 ? items.find(({ value }) => value === first) : undefined;
	const value = first === undefined ? ANY : only ? String(only.value) : TOGETHER;
	return Select(h, {
		key: field.id,
		props: {
			label: field.title,
			items: [
				{ value: ANY, label: any },
				...(value === TOGETHER ? [{ value, label: nameOf(values) }] : []),
				...items.map(({ value, label }) => ({ value: String(value), label }))
			],
			value,
			size: 'default',
			side: 'bottom'
		},
		onEmit: {
			Picked: ({ value }) =>
				value === TOGETHER
					? undefined
					: onPick(items.flatMap((item) => (String(item.value) === value ? [item.value] : [])))
		}
	});
};
