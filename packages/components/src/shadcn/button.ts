import { Button as ButtonPrimitive, type ButtonElement, type ButtonProps } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { buttonVariants } from './vega/button.ts';

const { base, variant: variants, size: sizes } = buttonVariants;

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
		.attrs({ 'data-slot': 'button', 'data-size': options.size });
