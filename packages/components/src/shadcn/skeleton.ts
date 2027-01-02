import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import { skeleton } from './vega/skeleton.ts';

export const Skeleton = <Msg>(h: Html.H<Msg>, options: { readonly class: string }) =>
	h.div.class(cn(skeleton, options.class)).attr('data-slot', 'skeleton');
