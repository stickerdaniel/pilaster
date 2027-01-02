import * as Schema from 'effect/Schema';
import type { Html } from 'effect/ui/html';
import { Combobox } from 'effect/ui/kit';
import { Avatar, CheckIcon, cn, Icon, ItemDetail, SearchIcon } from '#repo/components/internal';
import { isFoundBy } from '#repo/core/internal';

export const FilterItem = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	note: Schema.optionalKey(Schema.String),
	detail: Schema.optionalKey(Schema.String),
	lang: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	initials: Schema.optionalKey(Schema.String),
	apart: Schema.optionalKey(Schema.Boolean)
});
export type FilterItem = typeof FilterItem.Type;

export const FilterList = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key: string;
		readonly label: string;
		readonly placeholder: string;
		readonly empty: string;
		readonly items: readonly FilterItem[];
		readonly chosen?: readonly string[];
		readonly text: string;
		readonly searchable: boolean;
		readonly filtered: boolean;
		readonly onType: (text: string) => NoInfer<Msg>;
		readonly onPick: (values: readonly string[]) => NoInfer<Msg>;
	}
) => {
	const { key, label, placeholder, empty, items, chosen, text, searchable, filtered } = options;
	const isFound = isFoundBy(text);
	return Combobox(h, {
		key,
		props: {
			open: false,
			inline: true,
			items: items.map(({ value, label }) => ({ value, label })),
			inputValue: text,
			filter: 'none',
			filteredItems: filtered ? undefined : items.filter(({ label }) => isFound(label)),
			autoHighlight: true,
			...(chosen ? { multiple: true, value: chosen } : { value: null })
		},
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => undefined,
			Highlighted: () => undefined,
			Settled: () => undefined,
			RequestedInputValue: ({ inputValue, reason }) =>
				reason === 'item-press' ? undefined : options.onType(inputValue),
			Picked: ({ value, reason }) =>
				reason === 'escape-key' || value === null
					? undefined
					: options.onPick(typeof value === 'string' ? [value] : value)
		},
		view: (combobox) =>
			h.div.class('flex min-h-0 flex-auto flex-col').children(
				h.div
					.class(
						searchable
							? 'm-1 mb-0 flex h-8 shrink-0 items-center gap-2 rounded-lg border border-input/30 bg-input/30 px-2 max-md:h-10'
							: 'sr-only'
					)
					.children(
						Icon(h, SearchIcon, 'size-4 shrink-0 opacity-50'),
						combobox
							.input(
								h.input.class(
									'w-full min-w-0 bg-transparent text-base outline-hidden placeholder:text-muted-foreground md:text-sm'
								)
							)
							.attrs({
								'aria-label': label,
								placeholder,
								inputmode: searchable ? undefined : 'none'
							})
					),
				combobox.empty(h.div.class('px-3 py-6 text-center text-sm empty:hidden')).children(empty),
				combobox
					.list(
						h.div.class(
							'max-h-72 min-h-0 scroll-py-1 overflow-y-auto overscroll-contain p-1 data-empty:p-0 max-md:max-h-none max-md:px-2'
						)
					)
					.attr('aria-label', label)
					.children(
						combobox.items.flatMap(({ value, label }) => {
							const { note, detail, lang, initials, apart } =
								items.find((item) => item.value === value) ?? {};
							const mark = combobox.itemIndicator({ element: h.span, value });
							return [
								combobox
									.item({
										element: h.div.class(
											'flex min-h-8 w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground max-md:min-h-11'
										),
										value
									})
									.key(value)
									.children(
										chosen &&
											h.span
												.class(
													cn(
														'grid size-4 shrink-0 place-content-center rounded-[4px] border shadow-xs',
														mark
															? 'border-primary bg-primary text-primary-foreground'
															: 'border-input bg-background dark:bg-input/30'
													)
												)
												.attr('aria-hidden', 'true')
												.children(mark?.children(Icon(h, CheckIcon, 'size-3.5'))),
										initials !== undefined &&
											Avatar(h, { fallback: initials, size: 'sm', class: '-my-0.5' }),
										h.span
											.class('grid min-w-0')
											.children(
												h.span.class('truncate').attr('lang', lang).children(label),
												detail !== undefined && ItemDetail(h, detail)
											),
										note !== undefined &&
											h.span
												.class('min-w-0 flex-1 truncate pl-2 text-right text-muted-foreground')
												.children(note)
									),
								...(apart && text === ''
									? [
											combobox
												.separator(h.div.class('-mx-1 my-1 h-px bg-border'))
												.key(`${value} separator`)
										]
									: [])
							];
						})
					)
			)
	});
};
