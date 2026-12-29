import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { cn } from '#repo/components/internal';

export const number = (count: number) => count.toLocaleString('en');
export const counted = (count: number, one: string, other = `${one}s`) =>
	`${number(count)} ${count === 1 ? one : other}`;
const and = new Intl.ListFormat('en-GB', { type: 'conjunction' });
export const listed = (words: readonly string[]) => and.format(words);

const MOST_NAMED = 3;
export const named = (words: readonly string[]) =>
	words.length > MOST_NAMED
		? listed([...words.slice(0, MOST_NAMED - 1), `${number(words.length - MOST_NAMED + 1)} more`])
		: listed(words);

export const TRIGGERS =
	'rounded-md bg-background max-md:[&_[data-slot$=trigger]]:h-10 [&_[aria-invalid]:not(:focus-visible)]:ring-0';
export const SIDES = 'px-4 lg:px-6';

export const sectionOf = <Msg, R = never>(
	h: Html.H<Msg>,
	{
		key,
		title,
		id,
		action
	}: {
		readonly key: string;
		readonly title: string;
		readonly id?: string;
		readonly action?: View.Content<Msg, R>;
	},
	...children: ReadonlyArray<View.Input<Msg, R>>
) =>
	h.div
		.key(key)
		.class(cn(SIDES, 'flex items-center gap-4 py-4.5'))
		.children(
			h.div.class('min-w-0 flex-1 gap-x-4 lg:flex').children(
				h.h2
					.id(id ?? `import-${key}`)
					.class('shrink-0 pb-1 text-base font-medium lg:w-56')
					.children(title),
				h.div.class('min-w-0 flex-1').children(...children)
			),
			action !== undefined && h.div.children(action)
		);

export const said = <Msg>(h: Html.H<Msg>, title: string, text?: string) => [
	h.p.class('font-medium wrap-anywhere').children(title),
	text !== undefined && h.p.class('text-pretty wrap-anywhere text-muted-foreground').children(text)
];

export const verdictOf = <Msg>(h: Html.H<Msg>, text: string) =>
	h.p.class('text-lg leading-6 font-semibold text-pretty').children(text);
