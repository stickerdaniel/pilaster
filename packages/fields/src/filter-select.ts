import type { Html } from 'effect/ui/html';
import { Select } from '#repo/components/internal';
import { ANY } from './parts.ts';
import type { Filtered } from './type.ts';

export const FilterSelect = <Msg, Value>(
	h: Html.H<Msg>,
	{ field, values, onPick }: Filtered<Msg, Value>,
	{
		any,
		items
	}: {
		readonly any: string;
		readonly items: ReadonlyArray<{
			readonly value: Value & (string | boolean);
			readonly label: string;
		}>;
	}
) => {
	const chosen = items.find(({ value }) => value === values[0]);
	return Select(h, {
		key: field.id,
		props: {
			label: field.title,
			items: [
				{ value: ANY, label: any },
				...items.map(({ value, label }) => ({ value: String(value), label }))
			],
			value: chosen ? String(chosen.value) : ANY,
			size: 'default',
			side: 'bottom'
		},
		onEmit: {
			Picked: ({ value }) =>
				onPick(items.flatMap((item) => (String(item.value) === value ? [item.value] : [])))
		}
	});
};
