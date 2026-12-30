import type { Html } from 'effect/ui/html';
import { CircleQuestionMarkIcon, Icon, Tooltip, TooltipContent } from '#repo/components/internal';
import type { AnyMetric } from '#repo/core';

export const metricHelp = <Msg>(
	h: Html.H<Msg>,
	{ metricName, title, help }: Pick<AnyMetric, 'metricName' | 'title' | 'help'>,
	{ open, onOpen, onClose }: { readonly open: boolean; readonly onOpen: Msg; readonly onClose: Msg }
) =>
	help !== undefined &&
	Tooltip(h, {
		key: `help ${metricName}`,
		props: { open, sideOffset: 8, closeOnClick: false, describesTrigger: true },
		onEmit: { RequestedOpen: () => onOpen, RequestedClose: () => onClose },
		view: (tooltip) =>
			h.span.class('relative z-10 inline-flex').children(
				tooltip
					.trigger(
						h.button.class(
							'relative rounded-full outline-hidden after:absolute after:-inset-2.5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'
						)
					)
					.attrs({ type: 'button', 'aria-label': `About ${title}` })
					.on('click', onOpen)
					.children(Icon(h, CircleQuestionMarkIcon, 'size-3.5')),
				TooltipContent(h, tooltip).children(help)
			)
	});
