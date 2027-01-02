import { cn } from './shadcn/utils.ts';
import { checkbox, checkboxIndicator } from './shadcn/vega/checkbox.ts';
import { comboboxEmpty, comboboxItem, comboboxList } from './shadcn/vega/combobox-popup.ts';
import {
	inputGroup,
	inputGroupAddonVariants,
	inputGroupControl
} from './shadcn/vega/input-group.ts';
import { input } from './shadcn/vega/input.ts';
import { selectContent, selectGroup } from './shadcn/vega/select-popup.ts';

export {
	selectItem as SELECT_ROW,
	selectItemIndicator as SELECT_MARK,
	selectItemText as SELECT_ROW_TEXT,
	selectPositioner as SELECT_POSITIONER
} from './shadcn/vega/select-popup.ts';
export {
	comboboxContent as COMBOBOX_POPUP,
	comboboxItem as ROW,
	comboboxItemIndicator as ROW_MARK,
	comboboxPositioner as COMBOBOX_POSITIONER
} from './shadcn/vega/combobox-popup.ts';

export const SELECT_POPUP = cn(selectContent, 'w-auto');

export const SELECT_LIST = cn(selectGroup, 'w-full min-w-(--anchor-width)');

export const COMBOBOX_LIST = cn(comboboxList, 'has-[>.sticky]:scroll-pb-13');

export const NOTHING_FOUND = cn(comboboxEmpty, 'flex empty:hidden');

export const TICK_ROW = cn(comboboxItem, 'items-start pr-2');

export const TICK_BOX = cn(checkbox, 'mt-0.5');

export const TICK = cn(checkboxIndicator, '**:text-primary-foreground!');

export const SEARCH = cn(inputGroup, 'w-auto');

export const SEARCH_ICON = cn(
	inputGroupAddonVariants.base,
	inputGroupAddonVariants.align['inline-start']
);

export const SEARCH_INPUT = cn(input, inputGroupControl);
