import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';

interface ClassOption {
	readonly class?: string;
}

export const Table = <Msg>(h: Html.H<Msg>, options: ClassOption & { readonly container: string }) =>
	h.table
		.class(cn('w-full caption-bottom text-sm', options.class))
		.attr('data-slot', 'table')
		.forward((table) =>
			h.div
				.class(cn('relative w-full overflow-x-auto', options.container))
				.attrs({ 'data-slot': 'table-container', 'data-scroll': 'table' })
				.children(table)
		);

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
