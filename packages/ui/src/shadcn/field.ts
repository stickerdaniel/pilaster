import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';

export interface FieldOptions {
	readonly id: string;
	readonly label: string;
	readonly optional?: boolean;
	readonly help?: string | undefined;
	readonly error?: string | undefined;
	readonly reserved?: readonly string[] | undefined;
}

export const noteOf = (id: string) => `${id}-note`;

const NOTE = 'col-start-1 row-start-1 text-sm text-pretty wrap-anywhere';

export const Field = <Msg, R = never>(
	h: Html.H<Msg>,
	{ id, label, optional, help, error, reserved = [] }: FieldOptions,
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
			(error !== undefined || help !== undefined || reserved.length > 0) &&
				h.div.class('grid grid-cols-1').children(
					error !== undefined
						? h.p
								.class(`${NOTE} text-destructive`)
								.attrs({ id: noteOf(id), role: 'alert' })
								.children(error)
						: help !== undefined &&
								h.p.class(`${NOTE} text-muted-foreground`).id(noteOf(id)).children(help),
					reserved
						.filter((note) => error !== undefined || note !== help)
						.map((note) => h.p.class(`${NOTE} invisible`).children(note))
				)
		);
