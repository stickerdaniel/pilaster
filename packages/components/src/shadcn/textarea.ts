import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import { textarea } from './vega/textarea.ts';

export const Textarea = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly class?: string;
		readonly value: string;
		readonly readonly: boolean;
		readonly invalid: boolean;
		readonly onUpdate: (event: { readonly value: string }) => NoInfer<Msg>;
	}
) =>
	h.textarea
		.class(cn(textarea, options.class))
		.attrs({
			'data-slot': 'textarea',
			readonly: options.readonly ? '' : undefined,
			'aria-invalid': options.invalid ? 'true' : undefined
		})
		.value(options.value)
		.on('input', ({ value }) => options.onUpdate({ value }));
