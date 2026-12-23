import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';

export const Skeleton = <Msg>(h: Html.H<Msg>, options: { readonly class: string }) =>
	h.div.class(cn('animate-none rounded-md bg-muted', options.class)).attr('data-slot', 'skeleton');
