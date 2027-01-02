import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import { label } from './vega/label.ts';

export const Label = <Msg>(h: Html.H<Msg>, options: { readonly class?: string } = {}) =>
	h.label.class(cn(label, options.class)).attr('data-slot', 'label');
