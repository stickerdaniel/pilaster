import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';

const variants = {
	outline: 'border-border text-foreground',
	secondary: 'bg-secondary text-secondary-foreground',
	destructive: 'bg-destructive/10 text-destructive-text dark:bg-destructive/20',
	success: 'bg-success/10 text-success-text dark:bg-success/20',
	warning: 'bg-warning/10 text-warning-text dark:bg-warning/20'
};

export type BadgeVariant = keyof typeof variants;

export const BAR_COLORS: Readonly<Record<BadgeVariant, string>> = {
	outline: 'bg-foreground',
	secondary: 'bg-muted-foreground',
	destructive: 'bg-destructive-text',
	success: 'bg-success-text',
	warning: 'bg-warning-text'
};

export const Badge = <Msg>(h: Html.H<Msg>, options: { readonly variant: BadgeVariant }) =>
	h.span
		.class(
			cn(
				'flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap',
				variants[options.variant]
			)
		)
		.attr('data-slot', 'badge');
