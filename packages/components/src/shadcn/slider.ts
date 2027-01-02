import type { Html } from 'effect/ui/html';
import { Slider as SliderPrimitive } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { slider, sliderControl, sliderRange, sliderThumb, sliderTrack } from './vega/slider.ts';

export const Slider = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly class?: string;
		readonly label: string;
		readonly text: string;
		readonly value: number;
		readonly disabled?: boolean;
		readonly onMove: (value: number) => NoInfer<Msg>;
	}
) =>
	SliderPrimitive(h, {
		props: { value: options.value, disabled: options.disabled ?? false },
		onEmit: {
			Moved: ({ value }) => (typeof value === 'number' ? options.onMove(value) : undefined),
			Committed: () => undefined
		},
		view: (parts) =>
			parts
				.root(h.div.class(cn(slider, options.class)))
				.attr('data-slot', 'slider')
				.children(
					parts
						.control(h.div.class(sliderControl))
						.attr('data-slot', 'slider-control')
						.children(
							parts
								.track(h.div.class(sliderTrack))
								.attr('data-slot', 'slider-track')
								.children(
									parts.indicator(h.div.class(sliderRange)).attr('data-slot', 'slider-range')
								),
							parts
								.thumb({
									element: h.span.class(sliderThumb),
									input: h.input.attrs({
										'aria-label': options.label,
										'aria-valuetext': options.text
									})
								})
								.attr('data-slot', 'slider-thumb')
						)
				)
	});
