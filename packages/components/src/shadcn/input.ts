import { Input as InputPrimitive, type InputElement, type InputProps } from 'effect/ui/kit';
import { cn } from './utils.ts';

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
		.class(
			cn(
				'h-9 w-full min-w-0 supports-[-webkit-touch-callout:none]:appearance-none rounded-md border border-input bg-transparent px-2.5 py-1 text-base shadow-xs outline-hidden transition-field-colors placeholder:text-muted-foreground read-only:opacity-50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40',
				options.class
			)
		)
		.attr('data-slot', 'input');
};
