import type { Html } from 'effect/ui/html';
import { Progress as ProgressPrimitive } from 'effect/ui/kit';

export const Progress = <Msg>(
	h: Html.H<Msg>,
	{
		label,
		value,
		max,
		text
	}: {
		readonly label: string;
		readonly value: number;
		readonly max: number;
		readonly text: string;
	}
) =>
	ProgressPrimitive(h, {
		props: { value, max, valueText: text },
		view: (progress) =>
			progress
				.root(h.div)
				.attrs({ 'data-slot': 'progress', 'aria-label': label })
				.children(
					progress
						.track(h.div.class('h-1.5 overflow-hidden rounded-full bg-border'))
						.children(progress.indicator(h.div.class('rounded-full bg-primary')))
				)
	});
