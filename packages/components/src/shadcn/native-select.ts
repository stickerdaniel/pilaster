import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { ChevronDownIcon, Icon } from '../icon.ts';
import { cn } from './utils.ts';
import {
	nativeSelect,
	nativeSelectIcon,
	nativeSelectOption,
	nativeSelectWrapper
} from './vega/native-select.ts';

export const NativeSelect = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly class?: string;
		readonly id: string;
		readonly autocomplete: string;
		readonly placeholder: string;
		readonly items: ReadonlyArray<{ readonly value: string; readonly label: string }>;
		readonly value: string;
		readonly readonly: boolean;
		readonly invalid: boolean;
		readonly describedBy: string | undefined;
		readonly autofocus: boolean;
		readonly onPick: (value: string) => NoInfer<Msg>;
	}
): View.Content<Msg> => {
	const { id, autocomplete, placeholder, items, value, onPick } = options;
	return h.div.class(cn(nativeSelectWrapper, options.class)).children(
		h.select
			.class(nativeSelect)
			.attrs({
				id,
				autocomplete: autocomplete as 'country',
				autofocus: options.autofocus ? '' : undefined,
				'data-slot': 'native-select',
				'data-readonly': options.readonly ? '' : undefined,
				'aria-invalid': options.invalid ? 'true' : undefined,
				'aria-describedby': options.describedBy
			})
			.value(value)
			.on('change', ({ value }) => (options.readonly ? undefined : onPick(value)))
			.children(
				[{ value: '', label: placeholder }, ...items].map((item) =>
					h.option
						.key(item.value)
						.class(nativeSelectOption)
						.attr('value', item.value)
						.children(item.label)
				)
			),
		Icon(h, ChevronDownIcon, nativeSelectIcon)
	);
};
