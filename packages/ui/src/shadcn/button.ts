import { Button as ButtonPrimitive, type ButtonElement, type ButtonProps } from 'effect/ui/kit';
import { cn } from './utils.ts';

const base =
	"group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-control-colors outline-hidden select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

const variants = {
	outline:
		'border-border bg-background shadow-xs hover:bg-muted hover:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
	ghost: 'hover:bg-muted hover:text-foreground dark:hover:bg-muted/50'
};

const sizes = {
	sm: 'h-8 gap-1 rounded-[min(var(--radius-md),10px)] px-2.5',
	'icon-sm': 'size-8 rounded-[min(var(--radius-md),10px)]'
};

export const Button = <Msg, R = never>(
	h: { readonly button: ButtonElement<Msg> },
	options: {
		readonly variant: keyof typeof variants;
		readonly size: keyof typeof sizes;
		readonly class?: string;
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
		.class(cn(base, variants[options.variant], sizes[options.size], options.class))
		.attr('data-slot', 'button');
