import type { Html } from 'effect/ui/html';
import {
	Anchor,
	anchorLabel,
	CircleQuestionMarkIcon,
	Icon,
	Popover,
	PopoverContent,
	Tooltip,
	TooltipContent
} from '#repo/components/internal';
import type { AnyMetric } from '#repo/core';

const TRIGGER =
	'relative rounded-full outline-hidden after:absolute after:-inset-2.5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

export const metricHelp = <Msg>(
	h: Html.H<Msg>,
	{
		metricName,
		title,
		help,
		helpLink
	}: Pick<AnyMetric, 'metricName' | 'title' | 'help'> & Partial<Pick<AnyMetric, 'helpLink'>>,
	{ open, onOpen, onClose }: { readonly open: boolean; readonly onOpen: Msg; readonly onClose: Msg }
) => {
	if (help === undefined) return false as const;
	const key = `help ${metricName}`;
	const label = `About ${title}`;
	const icon = Icon(h, CircleQuestionMarkIcon, 'size-3.5');
	const onEmit = { RequestedOpen: () => onOpen, RequestedClose: () => onClose };
	if (helpLink)
		return Popover(h, {
			key,
			props: { open, sideOffset: 8, collisionPadding: 8 },
			onEmit: { ...onEmit, Settled: () => undefined },
			view: (popover) =>
				h.span.class('relative z-10 inline-flex').children(
					popover
						.trigger({ element: h.button.class(TRIGGER) })
						.attrs({ type: 'button', 'aria-label': label })
						.children(icon),
					PopoverContent(h, popover, {
						class: 'w-fit max-w-xs gap-2 p-3 text-pretty wrap-anywhere'
					})
						.attr('aria-label', label)
						.children(
							h.p.children(help),
							Anchor(h, helpLink)
								.class(
									'inline-flex w-fit items-center gap-1.5 rounded-sm font-medium underline decoration-foreground/25 underline-offset-4 outline-hidden hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50'
								)
								.children(anchorLabel(h, helpLink.title, helpLink))
						)
				)
		});
	return Tooltip(h, {
		key,
		props: { open, sideOffset: 8, closeOnClick: false, describesTrigger: true },
		onEmit,
		view: (tooltip) =>
			h.span
				.class('relative z-10 inline-flex')
				.children(
					tooltip
						.trigger(h.button.class(TRIGGER))
						.attrs({ type: 'button', 'aria-label': label })
						.on('click', onOpen)
						.children(icon),
					TooltipContent(h, tooltip).children(help)
				)
	});
};
