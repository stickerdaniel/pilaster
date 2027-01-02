import { Input as InputPrimitive, type InputElement, type InputProps } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { input } from './vega/input.ts';

export const Input = <Msg>(
	h: { readonly input: InputElement<Msg> },
	options: {
		readonly class?: string;
		readonly props: InputProps | { readonly value?: undefined };
		readonly onUpdate?: (event: { readonly value: string }) => NoInfer<Msg>;
	}
) => {
	const { props, onUpdate } = options;
	const own = onUpdate ? h.input.on('input', ({ value }) => onUpdate({ value })) : h.input;
	return (props.value === undefined ? own : InputPrimitive(h, { props, onUpdate }))
		.class(cn(input, options.class))
		.attr('data-slot', 'input');
};
