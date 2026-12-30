import type { Renderer } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button } from './shadcn/button.ts';
import { ChevronDownIcon, Icon, ListFilterIcon, XIcon } from './shadcn/icon.ts';
import { Kbd } from './shadcn/kbd.ts';
import { cn } from './shadcn/utils.ts';

interface Opener<Msg> {
	readonly id: string;
	readonly ref?: Renderer.Ref<HTMLButtonElement>;
	readonly popup?: string | undefined;
	readonly onPress: NoInfer<Msg>;
}

const opener = <Msg>(
	h: Html.H<Msg>,
	{ id, ref, popup, onPress }: Opener<Msg>,
	look: { readonly variant: 'outline' | 'ghost'; readonly class: string }
) =>
	Button(h, { ...look, size: 'default', element: ref && h.button.ref(ref), onPress }).attrs({
		id,
		'aria-haspopup': 'dialog',
		'aria-expanded': popup ? 'true' : 'false',
		'aria-controls': popup
	});

export const FilterButton = <Msg>(
	h: Html.H<Msg>,
	options: Opener<Msg> & { readonly count: number; readonly shortcut?: string | undefined }
) => {
	const { count, shortcut } = options;
	return opener(h, options, {
		variant: 'outline',
		class: 'aria-expanded:bg-muted max-md:order-first max-md:h-10'
	})
		.attrs({ 'aria-label': 'Filter', 'aria-keyshortcuts': shortcut })
		.children(
			Icon(h, ListFilterIcon),
			h.span.class(count > 0 ? 'max-md:hidden' : '').children('Filter'),
			count > 0 && h.span.class('md:hidden').children(String(count)),
			shortcut !== undefined && Kbd(h).class('max-md:hidden').children(shortcut)
		);
};

export const ChangedDot = <Msg>(h: Html.H<Msg>, mark: string | undefined) =>
	mark !== undefined &&
	h.span
		.key('mark')
		.class('mr-0.5 size-1.5 shrink-0 rounded-full bg-foreground')
		.attrs({ role: 'img', 'aria-label': mark });

export const FilterChip = <Msg>(
	h: Html.H<Msg>,
	options: Opener<Msg> & {
		readonly title: string;
		readonly text: string | undefined;
		readonly any: string;
		readonly mark?: string | undefined;
		readonly class?: string;
		readonly onRemove: NoInfer<Msg>;
	}
) => {
	const { title, text, any, mark, onRemove } = options;
	const isSet = text !== undefined;
	return h.div
		.class(
			cn(
				'flex h-9 max-w-80 min-w-24 shrink-0 items-center rounded-md border border-border bg-background shadow-xs max-md:h-10 dark:border-input dark:bg-input/30',
				mark && 'border-foreground/60 max-md:order-first dark:border-foreground/60',
				options.class
			)
		)
		.attr('data-slot', 'filter-chip')
		.children(
			opener(h, options, {
				variant: 'ghost',
				class:
					'h-full min-w-0 flex-1 shrink justify-between font-normal aria-expanded:bg-muted max-md:h-10'
			})
				.attr('title', isSet ? `${title}: ${text}${mark ? `\n${mark}` : ''}` : mark)
				.children(
					ChangedDot(h, mark),
					h.span
						.class('mr-auto truncate')
						.children(
							isSet && h.span.class('text-muted-foreground').children(`${title}: `),
							isSet ? h.span.class('font-medium').children(text) : any
						),
					!isSet && Icon(h, ChevronDownIcon, 'text-muted-foreground')
				),
			isSet &&
				Button(h, {
					variant: 'ghost',
					size: 'icon-sm',
					class: 'text-muted-foreground max-md:size-10',
					onPress: onRemove
				})
					.attr('aria-label', `Remove the filter ${title}: ${text}`)
					.children(Icon(h, XIcon))
		);
};
