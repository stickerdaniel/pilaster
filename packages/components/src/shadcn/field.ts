import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';

interface Notes {
	readonly id: string;
	readonly help?: string | undefined;
	readonly error?: string | undefined;
	readonly reserved?: readonly string[] | undefined;
}

interface FieldOptions extends Notes {
	readonly label: string;
	readonly optional?: boolean;
	readonly left?: number | undefined;
}

export const noteOf = (id: string) => `${id}-note`;
export const leftOf = (id: string) => `${id}-left`;

const NOTE = 'col-start-1 row-start-1 text-sm text-pretty wrap-anywhere';

export const FieldNotes = <Msg>(h: Html.H<Msg>, { id, help, error, reserved = [] }: Notes) =>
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
	);

export const Field = <Msg, R = never>(
	h: Html.H<Msg>,
	{ label, optional, left, ...notes }: FieldOptions,
	...control: View.Children<Msg, R>
) =>
	h.div
		.class('flex min-w-0 flex-col gap-3')
		.attr('data-slot', 'field')
		.children(
			h.div.class('flex items-baseline justify-between gap-3').children(
				h.label
					.class('w-fit text-sm leading-snug font-medium')
					.attr('for', notes.id)
					.children(
						label,
						optional === true &&
							h.span.class('font-normal text-muted-foreground').children(' (optional)')
					),
				left !== undefined &&
					h.span
						.class('shrink-0 text-xs text-muted-foreground tabular-nums')
						.id(leftOf(notes.id))
						.children(`${left} ${left === 1 ? 'character' : 'characters'} left`)
			),
			...control,
			FieldNotes(h, notes)
		);
