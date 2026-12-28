import { Markdown, type Html } from 'effect/ui/html';
import { isLink, parsed } from './text.ts';

export { plain } from './text.ts';

export const drawn = <Msg>(h: Html.H<Msg>, text: string) =>
	Markdown.viewBlocks(h, parsed(text).document, {
		views: {
			Heading: (h, { level }, content) =>
				(h[`h${level === 1 ? 2 : level}`] as typeof h.h2).children(content),
			Image: (h, { alt }) => h.span.children(alt),
			Link: (h, { url }, content) =>
				isLink(url) ? h.a.attr('href', url).children(content) : h.span.children(content)
		}
	});
