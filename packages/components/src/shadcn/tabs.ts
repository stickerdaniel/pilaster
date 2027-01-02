import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Tabs } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { tabsListVariants, tabsRoot, tabsTrigger } from './vega/tabs.ts';

export { Tabs };

type TabsParts = Component.Headless.Parts<typeof Tabs>;

const LIST = cn(tabsListVariants.base, tabsListVariants.variant.default);

export const TabsRoot = <Msg>(h: Html.H<Msg>, tabs: TabsParts) =>
	tabs.root(h.div.class(tabsRoot)).attr('data-slot', 'tabs');

export const TabsList = <Msg>(h: Html.H<Msg>, tabs: TabsParts) =>
	tabs.list(h.div.class(LIST)).attrs({ 'data-slot': 'tabs-list', 'data-variant': 'default' });

export const TabsTrigger = <Msg>(h: Html.H<Msg>, tabs: TabsParts, value: string) =>
	tabs.tab({ element: h.button.class(tabsTrigger), value }).attr('data-slot', 'tabs-trigger');
