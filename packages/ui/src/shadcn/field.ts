import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';

export interface FieldOptions {
	readonly id: string;
	readonly label: string;
	readonly optional?: boolean;
	readonly help?: string | undefined;
	readonly error?: string | undefined;
}

export const noteOf = (id: string) => `${id}-note`;

export const Field = <Msg, R = never>(
	h: Html.H<Msg>,
	{ id, label, optional, help, error }: FieldOptions,
	...control: View.Children<Msg, R>
) =>
	h.div
		.class('flex min-w-0 flex-col gap-3')
		.attr('data-slot', 'field')
		.children(
			h.label
				.class('w-fit text-sm leading-snug font-medium')
				.attr('for', id)
				.children(
					label,
					optional === true &&
						h.span.class('font-normal text-muted-foreground').children(' (optional)')
				),
			...control,
			error !== undefined
				? h.p
						.class('text-sm text-pretty wrap-anywhere text-destructive')
						.attrs({ id: noteOf(id), role: 'alert' })
						.children(error)
				: help !== undefined &&
						h.p
							.class('text-sm text-pretty wrap-anywhere text-muted-foreground')
							.id(noteOf(id))
							.children(help)
		);
