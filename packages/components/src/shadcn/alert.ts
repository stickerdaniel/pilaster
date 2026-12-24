import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';

const variants = {
	default: 'text-card-foreground',
	destructive: 'text-destructive'
};

export const Alert = <Msg>(h: Html.H<Msg>, options: { readonly variant: keyof typeof variants }) =>
	h.div
		.class(
			cn(
				'grid w-full grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 rounded-lg border bg-card px-4 py-3 text-left text-sm *:[svg]:row-span-2 *:[svg]:size-4 *:[svg]:translate-y-0.5',
				variants[options.variant]
			)
		)
		.attrs({ 'data-slot': 'alert', role: options.variant === 'destructive' ? 'alert' : 'status' });

export const AlertTitle = <Msg>(h: Html.H<Msg>) =>
	h.div.class('col-start-2 font-medium').attr('data-slot', 'alert-title');

export const AlertDescription = <Msg>(h: Html.H<Msg>) =>
	h.div.class('col-start-2 text-pretty').attr('data-slot', 'alert-description');
