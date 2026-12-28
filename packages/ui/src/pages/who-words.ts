import type { Html } from 'effect/ui/html';
import { cn, Icon, PencilIcon } from '#repo/components/internal';
import type { WhoIsHere } from '#repo/core/internal';
import type { WhoPlace } from './who-edits.ts';

const othersOf = (count: number) => (count === 1 ? '1 other' : `${count} others`);

export const wordsOf = <Msg>(
	h: Html.H<Msg>,
	{ others, count, editsElsewhere }: WhoIsHere,
	place: WhoPlace
) => {
	if (count === 0 && !editsElsewhere) return [];
	const pencil =
		(place === 'page' || place === 'paged') && Icon(h, PencilIcon, 'mt-0.75 size-3.5 shrink-0');
	const [first = ''] = others;
	const verb = count > 1 ? 'are editing' : 'is editing';
	const nameOf = (name: string, fits: string) =>
		h.span.class(cn('font-medium text-foreground', fits)).attr('title', name).children(name);
	if (count === 0) return [pencil, 'You are editing this in another tab'];
	if (place !== 'page')
		return [
			pencil,
			h.span
				.class('flex min-w-0')
				.children(
					nameOf(first, 'truncate'),
					h.span
						.class('shrink-0 whitespace-pre')
						.children(count > 1 && ` and ${othersOf(count - 1)}`, ` ${verb}`)
				)
		];
	const more = count - others.length;
	const parts = [
		...others.map((name) => nameOf(name, 'wrap-anywhere')),
		...(more > 0 ? [othersOf(more)] : [])
	];
	return [
		pencil,
		h.span
			.class('min-w-0 text-pretty')
			.children(
				...parts.flatMap((part, at) => [
					at > 0 && (at === parts.length - 1 ? ' and ' : ', '),
					part
				]),
				` ${verb}`
			)
	];
};
