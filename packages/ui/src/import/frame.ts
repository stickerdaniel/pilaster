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

export const SIDES = 'px-4 @min-[44rem]:px-6';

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
		.class(
			cn(
				SIDES,
				'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-5 @min-[44rem]:grid-cols-[13.75rem_minmax(0,1fr)_auto] @min-[44rem]:gap-x-7'
			)
		)
		.children(
			h.h2
				.id(id ?? `import-${key}`)
				.class(
					cn(
						'text-base font-medium @max-[44rem]:col-start-1',
						action === undefined && '@max-[44rem]:col-span-2',
						'@min-[44rem]:self-start'
					)
				)
				.children(title),
			h.div
				.class(
					cn(
						'min-w-0 @max-[44rem]:col-start-1',
						action === undefined && '@max-[44rem]:col-span-2 @min-[44rem]:col-span-2'
					)
				)
				.children(...children),
			action !== undefined &&
				h.div
					.class(
						'@max-[44rem]:col-start-2 @max-[44rem]:row-span-2 @max-[44rem]:row-start-1 @min-[44rem]:self-center'
					)
					.children(action)
		);

export const said = <Msg>(h: Html.H<Msg>, title: string, text?: string) => [
	h.p.class('font-medium wrap-anywhere').children(title),
	text !== undefined && h.p.class('text-pretty wrap-anywhere text-muted-foreground').children(text)
];

export const verdictOf = <Msg>(h: Html.H<Msg>, text: string) =>
	h.p.class('text-lg leading-7 font-semibold text-pretty').children(text);
