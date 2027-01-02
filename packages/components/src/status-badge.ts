import type { Html } from 'effect/ui/html';
import { Badge as PlainBadge, type BadgeLook } from './shadcn/badge.ts';
import { cn } from './shadcn/utils.ts';

const looks = {
	outline: { variant: 'outline' },
	secondary: { variant: 'secondary' },
	destructive: { variant: 'destructive' },
	success: {
		variant: 'secondary',
		class: 'bg-success/10 text-success-text dark:bg-success/20'
	},
	warning: {
		variant: 'secondary',
		class: 'bg-warning/10 text-warning-text dark:bg-warning/20'
	}
} as const satisfies Readonly<Record<string, BadgeLook>>;

export type BadgeVariant = keyof typeof looks;

export const BAR_COLORS: Readonly<Record<BadgeVariant, string>> = {
	outline: 'bg-foreground',
	secondary: 'bg-muted-foreground',
	destructive: 'bg-destructive',
	success: 'bg-success-text',
	warning: 'bg-warning-text'
};

export const Badge = <Msg>(h: Html.H<Msg>, options: { readonly variant: BadgeVariant }) => {
	const { variant, class: colors }: BadgeLook = looks[options.variant];
	return PlainBadge(h, { variant, class: cn('align-top', colors) });
};
