import * as Schema from 'effect/Schema';
import type { Html } from 'effect/ui/html';
import { cn, Icon, IconShapes } from '#repo/components/internal';

export const LogoSource = Schema.Union([Schema.String, IconShapes]);
export type LogoSource = typeof LogoSource.Type;

export const Logo = <Msg>(h: Html.H<Msg>, logo: LogoSource, size: string) =>
	typeof logo === 'string'
		? h.img.class(cn('shrink-0 object-contain', size)).attrs({ src: logo, alt: '' })
		: Icon(h, logo, cn('shrink-0', size));
