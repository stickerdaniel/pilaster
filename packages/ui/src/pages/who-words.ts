import type { Html } from 'effect/ui/html';
import { Icon, PencilIcon } from '#repo/components/internal';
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
	if (count === 0) return [pencil, 'You are editing this in another tab'];
	const names = place === 'page' ? others : others.slice(0, 1);
	const more = count - names.length;
	const lastJoin = more > 0 ? ', ' : ' and ';
	return [
		pencil,
		h.span.class('flex min-w-0').children(
			h.span
				.class('truncate')
				.attr('title', names.join(', '))
				.children(
					...names.flatMap((name, at) => [
						at > 0 && (at === names.length - 1 ? lastJoin : ', '),
						h.span.class('font-medium text-foreground').children(name)
					])
				),
			h.span
				.class('shrink-0 whitespace-pre')
				.children(more > 0 && ` and ${othersOf(more)}`, count > 1 ? ' are editing' : ' is editing')
		)
	];
};
