import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { RadioGroupItem, RadioGroupPrimitive, RadioGroupRoot } from './shadcn/radio-group.ts';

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
			RadioGroupRoot(h, group, { class: options.class })
				.attrs({
					'aria-label': options.label,
					'aria-describedby': options.describedBy
				})
				.children(
					options.items.map(({ value, label, text }) =>
						h.label
							.key(value)
							.class('flex w-fit cursor-pointer items-start gap-3 text-sm max-md:min-h-11')
							.children(
								RadioGroupItem(h, group, { value, class: 'mt-0.5' }),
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
