import * as Schema from 'effect/Schema';
import type { Html } from 'effect/ui/html';
import { ExternalLinkIcon, Icon, LinkIcon } from './shadcn/icon.ts';

export const Destination = Schema.Struct({
	href: Schema.String,
	opens: Schema.Literals(['here', 'newTab', 'mail'])
});
type Destination = typeof Destination.Type;

const NOTES = { here: '', newTab: ' (opens in a new tab)', mail: ' (opens your mail app)' };

export const Anchor = <Msg>(h: Html.H<Msg>, { href, opens }: Destination) =>
	h.a.attrs({
		href,
		target: opens === 'newTab' ? '_blank' : undefined,
		rel: opens === 'newTab' ? 'noopener noreferrer' : undefined
	});

export const anchorName = (title: string, { opens }: Destination) => `${title}${NOTES[opens]}`;

export const anchorNote = <Msg>(h: Html.H<Msg>, { opens }: Destination) =>
	opens !== 'here' && h.span.class('sr-only').children(NOTES[opens]);

export const anchorLabel = <Msg>(
	h: Html.H<Msg>,
	title: string,
	destination: Destination,
	icon: 'before' | 'after' = 'after'
) => {
	const leaves = destination.opens !== 'here';
	return [
		icon === 'before' && Icon(h, leaves ? ExternalLinkIcon : LinkIcon),
		title,
		anchorNote(h, destination),
		icon === 'after' && leaves && Icon(h, ExternalLinkIcon, 'ml-auto size-3.5 opacity-60')
	];
};
