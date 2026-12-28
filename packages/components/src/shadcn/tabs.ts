import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Tabs } from 'effect/ui/kit';

export { Tabs };

type TabsParts = Component.Headless.Parts<typeof Tabs>;

export const TabsList = <Msg>(h: Html.H<Msg>, tabs: TabsParts) =>
	tabs
		.list(
			h.div.class(
				'inline-flex h-9 w-fit items-center rounded-lg bg-muted p-[3px] text-muted-foreground'
			)
		)
		.attr('data-slot', 'tabs-list');

export const TabsTrigger = <Msg>(h: Html.H<Msg>, tabs: TabsParts, value: string) =>
	tabs
		.tab({
			element: h.button.class(
				'inline-flex h-full items-center justify-center rounded-md border border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-foreground/65 outline-hidden transition-control-colors hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-active:bg-background data-active:text-foreground data-active:shadow-sm dark:text-muted-foreground dark:hover:text-foreground dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-foreground'
			),
			value
		})
		.attr('data-slot', 'tabs-trigger');
