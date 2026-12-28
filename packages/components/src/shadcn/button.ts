import { Button as ButtonPrimitive, type ButtonElement, type ButtonProps } from 'effect/ui/kit';
import { cn } from './utils.ts';

const base =
	"group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-control-colors outline-hidden select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

const variants = {
	default: 'bg-primary text-primary-foreground hover:bg-primary/80',
	outline:
		'border-border bg-background shadow-xs hover:bg-muted hover:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
	ghost: 'hover:bg-muted hover:text-foreground dark:hover:bg-muted/50',
	destructive:
		'bg-destructive/10 text-destructive-text hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40'
};

const sizes = {
	default: 'h-9 gap-1.5 px-2.5',
	sm: 'h-8 gap-1 rounded-[min(var(--radius-md),10px)] px-2.5',
	icon: 'relative size-9 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.25',
	'icon-sm': 'size-8 rounded-[min(var(--radius-md),10px)]'
};

interface Look {
	readonly variant: keyof typeof variants;
	readonly size: keyof typeof sizes;
	readonly class?: string;
}

export const buttonClass = ({ variant, size, class: own }: Look) =>
	cn(base, variants[variant], sizes[size], own);

export const Button = <Msg, R = never>(
	h: { readonly button: ButtonElement<Msg> },
	options: Look & {
		readonly element?: ButtonElement<Msg, R>;
		readonly props?: ButtonProps;
		readonly onPress?: NoInfer<Msg> | undefined;
	}
): ButtonElement<Msg, R> =>
	ButtonPrimitive(h, {
		element: options.element,
		props: options.props,
		onPress: options.onPress
	})
		.class(buttonClass(options))
		.attr('data-slot', 'button');
