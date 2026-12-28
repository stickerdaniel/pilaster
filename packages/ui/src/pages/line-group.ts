import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { labelOf, noteOf } from '#repo/components/internal';
import { isLine, ownerOf, type Entry } from './entries.ts';

export const inLineGroups = (entries: readonly Entry[]) => {
	const groups: Array<[Entry, ...Entry[]]> = [];
	for (const entry of entries) {
		const last = groups.at(-1);
		if (last && isLine(entry.field) && ownerOf(last[0]) === ownerOf(entry)) last.push(entry);
		else groups.push([entry]);
	}
	return groups;
};

export const LineGroup = <Msg, R = never>(
	h: Html.H<Msg>,
	options: { readonly id: string; readonly first: Entry; readonly grid: string },
	inputs: ReadonlyArray<View.Content<Msg, R>>
) => {
	const { id, first, grid } = options;
	const { within, nullable } = first.field;
	return h.div
		.key(ownerOf(first))
		.class('flex min-w-0 flex-col gap-4 rounded-md border p-4 xl:col-span-full')
		.attrs({
			role: 'group',
			'aria-labelledby': labelOf(id),
			'aria-describedby': within?.help === undefined ? undefined : noteOf(id)
		})
		.children(
			h.div.class('flex flex-col gap-1').children(
				h.p
					.id(labelOf(id))
					.class('text-sm leading-snug font-medium')
					.children(
						within?.title,
						nullable && h.span.class('font-normal text-muted-foreground').children(' (optional)')
					),
				within?.help !== undefined &&
					h.p
						.id(noteOf(id))
						.class('text-sm text-pretty text-muted-foreground')
						.children(within.help)
			),
			h.div.class(grid).children(inputs)
		);
};
