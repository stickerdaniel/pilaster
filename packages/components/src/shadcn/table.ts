import type { Html } from 'effect/ui/html';
import { SCROLL_RING, ScrollStop } from '../scroll-stop.ts';
import { cn } from './utils.ts';

interface ClassOption {
	readonly class?: string;
}

interface TableOptions extends ClassOption {
	readonly container: string;
	readonly holds: string | { readonly id: string; readonly title: string };
}

const REGION =
	'outline-hidden focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';

export const Table = <Msg>(h: Html.H<Msg>, { holds, ...options }: TableOptions) =>
	h.table
		.class(cn('w-full caption-bottom text-sm', options.class))
		.attr('data-slot', 'table')
		.forward((table) => {
			const isRegion = typeof holds !== 'string';
			const container = h.div
				.class(
					cn('relative w-full overflow-x-auto', isRegion ? REGION : SCROLL_RING, options.container)
				)
				.attrs({ 'data-slot': 'table-container', 'data-scroll': isRegion ? holds.id : 'table' })
				.children(table);
			return isRegion
				? container.attrs({ role: 'region', tabindex: '0', 'aria-label': holds.title })
				: container.onMount(ScrollStop({ name: holds }));
		});

export const TableHeader = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.thead.class(cn('[&_tr]:border-b', options.class)).attr('data-slot', 'table-header');

export const TableBody = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.tbody.class(cn('[&_tr:last-child]:border-0', options.class)).attr('data-slot', 'table-body');

export const TableRow = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.tr
		.class(cn('border-b transition-colors hover:bg-muted/50', options.class))
		.attr('data-slot', 'table-row');

export const TableHead = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.th
		.class(
			cn(
				'h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground',
				options.class
			)
		)
		.attr('data-slot', 'table-head');

export const TableCell = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.td
		.class(cn('p-2 align-middle whitespace-nowrap', options.class))
		.attr('data-slot', 'table-cell');
