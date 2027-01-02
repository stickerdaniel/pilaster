import type { Html } from 'effect/ui/html';
import { SCROLL_RING, ScrollStop } from './scroll-stop.ts';
import { Table as PlainTable, TableContainer } from './shadcn/table.ts';
import { cn } from './shadcn/utils.ts';

const REGION =
	'outline-hidden focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';

export const Table = <Msg>(
	h: Html.H<Msg>,
	{
		holds,
		container,
		class: own
	}: {
		readonly class?: string;
		readonly container: string;
		readonly holds: string | { readonly id: string; readonly title: string };
	}
) =>
	PlainTable(h, { ...(own !== undefined && { class: own }) }).forward((table) => {
		const isRegion = typeof holds !== 'string';
		const box = TableContainer(h, { class: cn(isRegion ? REGION : SCROLL_RING, container) })
			.attr('data-scroll', isRegion ? holds.id : 'table')
			.children(table);
		return isRegion
			? box.attrs({ role: 'region', tabindex: '0', 'aria-label': holds.title })
			: box.onMount(ScrollStop({ name: holds }));
	});
