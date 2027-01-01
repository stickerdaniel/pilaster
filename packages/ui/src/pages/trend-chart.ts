import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Slider } from 'effect/ui/kit';
import { cn } from '#repo/components/internal';
import { roomForEach } from './dates-that-fit.ts';

const Mark = Schema.Struct({ at: Schema.Number, text: Schema.String });

export const TrendProps = Schema.Struct({
	label: Schema.String,
	bars: Schema.Array(Schema.Struct({ text: Schema.String, amount: Schema.NullOr(Schema.Number) })),
	bottom: Schema.Number,
	top: Schema.Number,
	ticks: Schema.Array(Mark),
	days: Schema.Array(Mark)
});
export type TrendProps = typeof TrendProps.Type;

const TrendMessage = UiSchema.TaggedEnum({
	Read: { bar: Schema.Number },
	Left: {}
});

const percent = (share: number) => `${share * 100}%`;
const hiddenBelow = (room: number) => (room > 0 ? `calc((100cqi - ${room}em) * 999)` : undefined);

export const TrendChart = Html.component({
	name: 'TrendChart',
	props: TrendProps,
	model: Schema.Struct({ bar: Schema.NullOr(Schema.Number), shown: Schema.Boolean }),
	message: TrendMessage,
	restore: false
}).make({
	init: () => ({ bar: null, shown: false }),
	update: {
		Read: (_, { bar }) => ({ bar, shown: true }),
		Left: ($) => $.evolve({ shown: () => false })
	},
	view: (h, { bar, shown }) => {
		const { label, bars, bottom, top, ticks, days } = h.props;
		const last = bars.length - 1;
		const read = Math.min(bar ?? last, last);
		const heightOf = (amount: number) => (amount - bottom) / (top - bottom);
		const middleOf = (index: number) => (index + 0.5) / bars.length;
		const rooms = roomForEach(days);

		const column = ({ amount }: TrendProps['bars'][number], index: number, isClear: boolean) =>
			h.span
				.key(String(index))
				.class('relative min-w-0 flex-1')
				.on('pointerenter', TrendMessage.Read({ bar: index }))
				.children(
					amount !== null &&
						h.span
							.class(
								cn(
									'absolute inset-x-0 mx-auto w-[calc(100%-min(3px,20%))] max-w-6',
									amount === 0
										? 'h-0.5 bg-muted-foreground/70'
										: cn(
												'min-h-0.5 bg-chart',
												amount > 0 ? 'rounded-t-[min(3px,20%)]' : 'rounded-b-[min(3px,20%)]'
											),
									isClear || 'opacity-65'
								)
							)
							.style({
								bottom: percent(heightOf(Math.min(amount, 0))),
								height: amount === 0 ? undefined : percent(Math.abs(amount) / (top - bottom))
							})
				);

		const { text = '' } = bars[read] ?? {};
		const middle = percent(middleOf(read));

		const bubble = () =>
			h.div.class('pointer-events-none absolute inset-x-0 bottom-full').children(
				h.span
					.class(
						'absolute -bottom-1 size-2.5 -translate-x-1/2 rotate-45 rounded-[2px] bg-foreground'
					)
					.style({ left: middle }),
				h.span
					.class(
						'relative block w-fit rounded-md bg-foreground px-3 py-1.5 whitespace-nowrap text-background'
					)
					.style({ left: middle, transform: `translateX(-${middle})` })
					.children(text)
			);

		return Slider(h, {
			key: 'bars',
			props: { value: read, min: 0, max: Math.max(last, 1) },
			onEmit: {
				Moved: ({ value }) => TrendMessage.Read({ bar: Number(value) }),
				Committed: () => undefined
			},
			view: (slider) => {
				const isRead = shown || slider.activeThumbIndex === 0;
				return slider
					.root(
						h.div.class(
							'grid h-full grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] text-xs text-muted-foreground tabular-nums'
						)
					)
					.children(
						h.div
							.class('grid justify-items-end')
							.attr('aria-hidden', 'true')
							.children(
								ticks.map(({ at, text }) =>
									h.span
										.class(
											'relative col-start-1 row-start-1 translate-y-1/2 self-end pr-2 leading-4'
										)
										.style({ bottom: percent(at) })
										.children(text)
								)
							),
						slider
							.control(
								h.div
									.class(
										'relative col-start-2 cursor-default touch-pan-y rounded-xs ring-offset-2 ring-offset-card has-focus-visible:ring-3 has-focus-visible:ring-ring/50'
									)
									.style({ paddingInline: percent(0.5 / bars.length) })
							)
							.on('pointerleave', ({ pointerType }) =>
								pointerType === 'touch' ? undefined : TrendMessage.Left()
							)
							.children(
								ticks.map(({ at }) =>
									h.span
										.class('absolute inset-x-0 border-t border-border')
										.style({ bottom: percent(at) })
								),
								h.div
									.class('absolute inset-0 flex')
									.attr('aria-hidden', 'true')
									.children(
										bars.map((bar, index) => column(bar, index, !isRead || index === read))
									),
								slider.thumb({
									element: h.div.class('pointer-events-none absolute inset-0'),
									input: h.input
										.attrs({ 'aria-label': label, 'aria-valuetext': text })
										.on('blur', TrendMessage.Left())
								}),
								isRead && bubble()
							),
						h.div
							.class('@container relative col-start-2 flex h-6 items-end leading-4')
							.attr('aria-hidden', 'true')
							.children(
								days.map(({ at, text }, index) =>
									h.span
										.class('absolute overflow-hidden whitespace-nowrap')
										.style({
											left: percent(at),
											maxWidth: hiddenBelow(rooms[index] ?? 0),
											transform: `translateX(-${percent(at)})`
										})
										.children(text)
								)
							)
					);
			}
		});
	}
});
