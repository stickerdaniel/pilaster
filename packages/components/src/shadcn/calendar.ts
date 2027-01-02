import type { ButtonElement } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { buttonVariants } from './vega/button.ts';
import { calendarDayButton } from './vega/calendar.ts';

export type DayPlace = 'alone' | 'start' | 'middle' | 'end';

const DAY = cn(
	buttonVariants.base,
	buttonVariants.variant.ghost,
	buttonVariants.size.icon,
	calendarDayButton
);

export const CalendarDay = <Msg, R>(
	button: ButtonElement<Msg, R>,
	{ place, class: own }: { readonly place?: DayPlace | undefined; readonly class?: string }
) =>
	button.class(cn(DAY, own)).attrs({
		'data-selected-single': place === 'alone' ? 'true' : undefined,
		'data-range-start': place === 'start' ? 'true' : undefined,
		'data-range-middle': place === 'middle' ? 'true' : undefined,
		'data-range-end': place === 'end' ? 'true' : undefined
	});
