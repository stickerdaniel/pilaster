import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import { badgeVariants } from './vega/badge.ts';

const { base, variant: variants } = badgeVariants;

export interface BadgeLook {
	readonly variant: keyof typeof variants;
	readonly class?: string;
}

export const Badge = <Msg>(h: Html.H<Msg>, { variant, class: own }: BadgeLook) =>
	h.span.class(cn(base, variants[variant], own)).attr('data-slot', 'badge');
