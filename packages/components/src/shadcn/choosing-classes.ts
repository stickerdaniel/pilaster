export const TRIGGER =
	"flex w-full items-center justify-between gap-1.5 rounded-md border border-input bg-transparent py-2 pr-2 pl-2.5 text-left text-sm whitespace-nowrap shadow-xs outline-hidden transition-field-colors select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:opacity-50 data-readonly:opacity-50 data-[size=default]:h-9 data-[size=sm]:h-8 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

export const SELECT_TEXT = 'truncate data-placeholder:text-muted-foreground';

export const BOX =
	'flex min-h-9 w-full min-w-0 cursor-text flex-wrap items-center gap-1 rounded-md border border-input bg-transparent px-1.5 py-1 shadow-xs transition-field-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 data-readonly:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40';

export const CHIP =
	'flex h-6 max-w-full min-w-0 items-center gap-1 rounded-sm bg-secondary px-1.5 text-xs font-medium text-secondary-foreground outline-hidden focus:bg-primary focus:text-primary-foreground max-md:h-7';

export const CHIP_REMOVE =
	'grid size-6 shrink-0 cursor-default place-content-center rounded-sm opacity-70 hover:opacity-100 max-md:size-7';

export const MULTI_INPUT =
	'h-6 min-w-24 flex-1 bg-transparent px-1 text-base outline-hidden placeholder:text-muted-foreground max-md:h-7 md:text-sm';
