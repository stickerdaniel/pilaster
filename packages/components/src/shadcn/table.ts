import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import {
	table,
	tableBody,
	tableCell,
	tableContainer,
	tableHead,
	tableHeader,
	tableRow
} from './vega/table.ts';

interface ClassOption {
	readonly class?: string;
}

export const TableContainer = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.div.class(cn(tableContainer, options.class)).attr('data-slot', 'table-container');

export const Table = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.table.class(cn(table, options.class)).attr('data-slot', 'table');

export const TableHeader = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.thead.class(cn(tableHeader, options.class)).attr('data-slot', 'table-header');

export const TableBody = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.tbody.class(cn(tableBody, options.class)).attr('data-slot', 'table-body');

export const TableRow = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.tr.class(cn(tableRow, options.class)).attr('data-slot', 'table-row');

export const TableHead = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.th.class(cn(tableHead, options.class)).attr('data-slot', 'table-head');

export const TableCell = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
	h.td.class(cn(tableCell, options.class)).attr('data-slot', 'table-cell');
