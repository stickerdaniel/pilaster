import type { Html } from 'effect/ui/html';
import { cn } from '../shadcn/utils.ts';

export const inColor = (color: number) => ({ '--calendar': `var(--calendar-${color})` });

export const CalendarDot = <Msg>(
	h: Html.H<Msg>,
	{ color, class: extra }: { readonly color: number; readonly class?: string }
) =>
	h.span
		.class(cn('size-2 shrink-0 rounded-full bg-(--calendar)', extra))
		.style(inColor(color))
		.attr('data-slot', 'calendar-dot');
