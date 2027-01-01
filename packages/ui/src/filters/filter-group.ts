import type { Html } from 'effect/ui/html';
import { RadioGroup } from 'effect/ui/kit';

const ANSWERS = [
	{ value: 'any', label: 'Any', values: [] },
	{ value: 'yes', label: 'Yes', values: [true] },
	{ value: 'no', label: 'No', values: [false] }
];
const ITEMS = ANSWERS.map(({ value }) => ({ value }));

const answerOf = (values: readonly unknown[]) =>
	ANSWERS.find((answer) => JSON.stringify(answer.values) === JSON.stringify(values))?.value ?? null;

export const FilterGroup = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly rows: ReadonlyArray<{
			readonly field: string;
			readonly title: string;
			readonly values: readonly unknown[];
		}>;
		readonly onPick: (field: string, values: readonly boolean[]) => NoInfer<Msg>;
	}
) =>
	h.div
		.class('flex flex-col gap-3 overflow-y-auto p-3 max-md:p-4 outline-hidden')
		.attr('tabindex', '-1')
		.children(
			options.rows.map(({ field, title, values }) =>
				RadioGroup(h, {
					key: field,
					props: { value: answerOf(values), items: ITEMS },
					onEmit: {
						Picked: ({ value }) =>
							options.onPick(field, ANSWERS.find((answer) => answer.value === value)?.values ?? [])
					},
					view: (group) =>
						group
							.root(h.div.class('flex items-center justify-between gap-3'))
							.attr('aria-label', title)
							.children(
								h.span.class('min-w-0 truncate').children(title),
								h.div
									.class('flex shrink-0 rounded-lg bg-muted p-0.5')
									.children(
										ANSWERS.map(({ value, label }) =>
											group
												.radio({ element: h.button, value })
												.key(value)
												.class(
													'h-8 min-w-12 rounded-md px-2.5 text-sm font-medium text-muted-foreground outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-xs max-md:h-10'
												)
												.children(label)
										)
									)
							)
				})
			)
		);
