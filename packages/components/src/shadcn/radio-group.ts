import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { RadioGroup as RadioGroupPrimitive } from 'effect/ui/kit';
import { cn } from './utils.ts';

export interface RadioChoice<Msg> {
	readonly value: string;
	readonly label: View.Input<Msg>;
	readonly text?: string;
}

export const RadioGroup = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key?: string;
		readonly label: string;
		readonly value: string | null;
		readonly items: ReadonlyArray<RadioChoice<Msg>>;
		readonly class?: string;
		readonly describedBy?: string;
		readonly onPick: (value: string) => NoInfer<Msg>;
	}
) =>
	RadioGroupPrimitive(h, {
		key: options.key ?? options.label,
		props: { value: options.value, items: options.items.map(({ value }) => ({ value })) },
		onEmit: { Picked: ({ value }) => options.onPick(value) },
		view: (group) =>
			group
				.root(h.div.class(cn('flex gap-4', options.class ?? 'flex-col')))
				.attrs({
					'data-slot': 'radio-group',
					'aria-label': options.label,
					'aria-describedby': options.describedBy
				})
				.children(
					options.items.map(({ value, label, text }) =>
						h.label
							.key(value)
							.class('flex w-fit cursor-pointer items-start gap-3 text-sm max-md:min-h-11')
							.children(
								group
									.radio({
										element: h.button.class(
											'relative mt-0.5 grid size-4 shrink-0 place-content-center rounded-full border border-foreground/24 bg-background shadow-xs outline-hidden transition-control-colors after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary data-readonly:opacity-50 dark:bg-input/30 dark:data-checked:bg-primary'
										),
										value
									})
									.attr('data-slot', 'radio')
									.children(
										group
											.indicator({
												element: h.span.class('size-2 rounded-full bg-background'),
												value
											})
											?.children()
									),
								h.span
									.class('min-w-0')
									.children(
										h.span.class('block').children(label),
										text !== undefined &&
											h.span.class('block text-pretty text-muted-foreground').children(text)
									)
							)
					)
				)
	});
