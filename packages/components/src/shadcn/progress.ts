import type { Html } from 'effect/ui/html';
import { Progress as ProgressPrimitive } from 'effect/ui/kit';
import { cn } from './utils.ts';

export const Progress = <Msg>(
	h: Html.H<Msg>,
	{
		label,
		value,
		max,
		text,
		color = 'bg-primary'
	}: {
		readonly label: string;
		readonly value: number;
		readonly max: number;
		readonly text: string;
		readonly color?: string;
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
						.children(progress.indicator(h.div.class(cn('rounded-full', color))))
				)
	});
