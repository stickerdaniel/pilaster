import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';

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
		.class(
			cn(
				'flex field-sizing-content max-h-60 min-h-20 w-full resize-none rounded-md border border-input bg-transparent px-2.5 py-2 text-base shadow-xs outline-hidden transition-field-colors placeholder:text-muted-foreground read-only:opacity-50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40',
				options.class
			)
		)
		.attrs({
			'data-slot': 'textarea',
			readonly: options.readonly ? '' : undefined,
			'aria-invalid': options.invalid ? 'true' : undefined
		})
		.value(options.value)
		.on('input', ({ value }) => options.onUpdate({ value }));
