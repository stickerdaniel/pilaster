import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import { avatar, avatarFallback } from './vega/avatar.ts';

export const Avatar = <Msg>(
	h: Html.H<Msg>,
	options: { readonly fallback: string; readonly size?: 'default' | 'sm'; readonly class?: string }
) =>
	h.span
		.class(cn(avatar, options.class))
		.attrs({
			'data-slot': 'avatar',
			'data-size': options.size ?? 'default',
			'aria-hidden': 'true'
		})
		.children(
			h.span.class(avatarFallback).attr('data-slot', 'avatar-fallback').children(options.fallback)
		);
