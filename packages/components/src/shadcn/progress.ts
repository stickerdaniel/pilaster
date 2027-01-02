import type { Html } from 'effect/ui/html';
import { Progress as ProgressPrimitive } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { progress, progressIndicator, progressTrack } from './vega/progress.ts';

export const Progress = <Msg>(
	h: Html.H<Msg>,
	{
		label,
		value,
		max,
		text,
		color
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
		view: (parts) =>
			parts
				.root(h.div.class(progress))
				.attrs({ 'data-slot': 'progress', 'aria-label': label })
				.children(
					parts
						.track(h.div.class(progressTrack))
						.attr('data-slot', 'progress-track')
						.children(
							parts
								.indicator(h.div.class(cn(progressIndicator, color)))
								.attr('data-slot', 'progress-indicator')
						)
				)
	});
