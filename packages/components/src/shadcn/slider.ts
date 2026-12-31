import type { Html } from 'effect/ui/html';
import { Slider as SliderPrimitive } from 'effect/ui/kit';

export const Slider = <Msg>(
	h: Html.H<Msg>,
	{
		label,
		text,
		value,
		disabled = false,
		onMove
	}: {
		readonly label: string;
		readonly text: string;
		readonly value: number;
		readonly disabled?: boolean;
		readonly onMove: (value: number) => NoInfer<Msg>;
	}
) =>
	SliderPrimitive(h, {
		props: { value, disabled },
		onEmit: {
			Moved: ({ value }) => (typeof value === 'number' ? onMove(value) : undefined),
			Committed: () => undefined
		},
		view: (slider) =>
			slider
				.root(h.div.class('mx-1.5 min-w-0 flex-1 data-disabled:opacity-50 max-md:mx-2.5'))
				.attr('data-slot', 'slider')
				.children(
					slider.control(h.div.class('flex h-10 w-full touch-none items-center')).children(
						slider.track(h.div.class('relative h-1.5 w-full rounded-full bg-border')).children(
							slider.indicator(
								h.div.class(
									'absolute inset-y-0 left-(--slider-indicator-start) w-(--slider-indicator-size) rounded-full bg-primary'
								)
							),
							slider.thumb({
								element: h.span.class(
									'absolute top-1/2 left-(--slider-thumb-position) size-4 -translate-1/2 rounded-full border-2 border-primary bg-background shadow-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/50 max-md:size-5 dark:bg-foreground'
								),
								input: h.input.attrs({ 'aria-label': label, 'aria-valuetext': text })
							})
						)
					)
				)
	});
