import { Input as InputPrimitive, type InputElement, type InputProps } from 'effect/ui/kit';
import { cn } from './utils.ts';

export const Input = <Msg>(
	h: { readonly input: InputElement<Msg> },
	options: {
		readonly class?: string;
		readonly props: InputProps;
		readonly onUpdate: (event: { readonly value: string }) => NoInfer<Msg>;
	}
) =>
	InputPrimitive(h, { props: options.props, onUpdate: options.onUpdate })
		.class(
			cn(
				'h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 py-1 text-base shadow-xs outline-hidden transition-field-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30',
				options.class
			)
		)
		.attr('data-slot', 'input');
