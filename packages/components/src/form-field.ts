import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { ClippedText, RevealClippedText } from './clipped-text.ts';
import { CLASHES, ClashNote, MarkedClash, type Clash } from './shadcn/clash.ts';
import { FieldDescription, FieldError, fieldLabelClass, FieldRoot } from './shadcn/field.ts';
import { cn } from './shadcn/utils.ts';
import { Badge } from './status-badge.ts';

interface Notes<Msg> {
	readonly id: string;
	readonly help?: string | undefined;
	readonly clips?: boolean | undefined;
	readonly error?: string | undefined;
	readonly repeats?: boolean | undefined;
	readonly reserved?: readonly string[] | undefined;
	readonly clash?: Clash<Msg> | undefined;
}

interface FieldOptions<Msg> extends Notes<Msg> {
	readonly label: string;
	readonly language?: string | undefined;
	readonly optional?: boolean;
	readonly isGroup?: boolean;
	readonly missing?: boolean;
	readonly invalid?: boolean;
	readonly left?: number | undefined;
	readonly read?: string | undefined;
	readonly bare?: boolean | undefined;
}

export const labelOf = (id: string) => `${id}-label`;
export const noteOf = (id: string) => `${id}-note`;
export const leftOf = (id: string) => `${id}-left`;

const NOTE = 'col-start-1 row-start-1 text-sm leading-normal text-pretty wrap-anywhere';

export const FieldNotes = <Msg>(
	h: Html.H<Msg>,
	{ id, help, clips, error, repeats, reserved = [], clash }: Notes<Msg>
) => {
	const said = clash?.text ?? error;
	if (said === undefined && help === undefined && reserved.length === 0) return false;
	const how = { id: noteOf(id), tells: !repeats };
	const isCut = clips === true && said === undefined && help !== undefined;
	const note = clash
		? error === undefined
			? h.div
					.class('col-start-1 row-start-1')
					.attr('data-clash', '')
					.children(MarkedClash(h, clash, how))
			: FieldError(h, { class: NOTE }).children(ClashNote(h, clash, how))
		: error !== undefined
			? FieldError(h, { class: NOTE })
					.attrs({ id: noteOf(id), role: repeats ? undefined : 'alert' })
					.children(error)
			: help !== undefined &&
				FieldDescription(h, { class: NOTE })
					.id(noteOf(id))
					.children(isCut ? ClippedText(h, help).id(`${noteOf(id)}-text`) : help);
	return h.div.class('grid grid-cols-1').children(
		isCut && RevealClippedText(h, { key: noteOf(id) }),
		reserved
			.filter((each) => said !== undefined || each !== help)
			.map((each) => h.p.class(`${NOTE} invisible`).children(each)),
		note
	);
};

export const MissingBadge = <Msg>(h: Html.H<Msg>) =>
	Badge(h, { variant: 'warning' }).attr('data-slot', 'missing').children('Missing');

const lettersLeft = (left: number) =>
	`${Math.abs(left).toLocaleString('en')} ${Math.abs(left) === 1 ? 'character' : 'characters'} ${left < 0 ? 'too many' : 'left'}`;

export const Field = <Msg, R = never>(
	h: Html.H<Msg>,
	{
		label,
		language,
		optional,
		isGroup,
		missing,
		invalid,
		left,
		read,
		bare,
		...notes
	}: FieldOptions<Msg>,
	...control: View.Children<Msg, R>
) => {
	if (bare)
		return h.div
			.class('contents')
			.attr('data-slot', 'field')
			.children(
				h.label
					.class('sr-only')
					.attrs({ id: labelOf(notes.id), for: notes.id })
					.children(label),
				...control
			);
	const about = [language, optional === true && 'optional'].filter(Boolean).join(', ');
	const isInvalid = invalid ?? notes.error !== undefined;
	return FieldRoot(h, {
		class: cn('relative min-w-0', notes.error === undefined && notes.clash && CLASHES),
		invalid: isInvalid && !isGroup
	}).children(
		h.div.class('flex items-baseline justify-between gap-3').children(
			(isGroup === true ? h.span : h.label.attr('for', notes.id))
				.class(cn(fieldLabelClass, isInvalid && isGroup && 'text-destructive'))
				.attrs({ id: labelOf(notes.id) })
				.children(
					h.span.children(
						label,
						about !== '' &&
							h.span.class('font-normal text-muted-foreground').children(` (${about})`)
					)
				),
			missing === true
				? h.span.class('-my-1').id(leftOf(notes.id)).children(MissingBadge(h))
				: (read ?? left) !== undefined &&
						h.span
							.class(
								cn(
									'shrink-0 text-xs text-muted-foreground tabular-nums',
									left !== undefined && left < 0 && 'text-destructive'
								)
							)
							.id(leftOf(notes.id))
							.attr('aria-live', read === undefined ? undefined : 'polite')
							.children(read ?? lettersLeft(left ?? 0))
		),
		...control,
		FieldNotes(h, notes)
	);
};
