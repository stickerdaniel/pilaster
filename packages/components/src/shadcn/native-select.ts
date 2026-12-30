import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { TRIGGER } from './choosing-classes.ts';
import { ChevronDownIcon, Icon } from './icon.ts';
import { cn } from './utils.ts';

export const NativeSelect = <Msg>(
	h: Html.H<Msg>,
	options: {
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
	return h.div.class('relative').children(
		h.select
			.class(
				cn(
					TRIGGER,
					'h-9 appearance-none truncate py-0 pr-8 max-md:text-base',
					value === '' && 'text-muted-foreground',
					options.readonly && 'opacity-50'
				)
			)
			.attrs({
				id,
				autocomplete: autocomplete as 'country',
				autofocus: options.autofocus ? '' : undefined,
				'data-slot': 'native-select',
				'aria-invalid': options.invalid ? 'true' : undefined,
				'aria-describedby': options.describedBy
			})
			.value(value)
			.on('change', ({ value }) => (options.readonly ? undefined : onPick(value)))
			.children(
				[{ value: '', label: placeholder }, ...items].map((item) =>
					h.option
						.key(item.value)
						.class('bg-popover text-popover-foreground')
						.attr('value', item.value)
						.children(item.label)
				)
			),
		h.span
			.class('absolute top-2.5 right-2 pointer-events-none')
			.children(Icon(h, ChevronDownIcon, 'size-4 text-muted-foreground'))
	);
};
