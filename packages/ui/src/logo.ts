import type { Html } from 'effect/ui/html';
import { cn } from '#repo/components/internal';

export const Logo = <Msg>(h: Html.H<Msg>, src: string, size: string) =>
	h.img.class(cn('shrink-0 object-contain', size)).attrs({ src, alt: '' });
