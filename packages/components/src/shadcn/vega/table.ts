export const tableContainer = 'relative w-full overflow-x-auto';
export const table = 'w-full caption-bottom text-sm';
export const tableHeader = '[&_tr]:border-b';
export const tableBody = '[&_tr:last-child]:border-0';
export const tableRow =
	'border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted';
export const tableHead =
	'h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0';
export const tableCell = 'p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0';
