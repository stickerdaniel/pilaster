import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import { alertDescription, alertTitle, alertVariants } from './vega/alert.ts';

const { base, variant: variants } = alertVariants;

export const Alert = <Msg>(
	h: Html.H<Msg>,
	{ variant, class: own }: { readonly variant: keyof typeof variants; readonly class?: string }
) =>
	h.div
		.class(cn(base, variants[variant], own))
		.attrs({ 'data-slot': 'alert', role: variant === 'destructive' ? 'alert' : 'status' });

export const AlertTitle = <Msg>(h: Html.H<Msg>) =>
	h.div.class(alertTitle).attr('data-slot', 'alert-title');

export const AlertDescription = <Msg>(h: Html.H<Msg>) =>
	h.div.class(alertDescription).attr('data-slot', 'alert-description');
