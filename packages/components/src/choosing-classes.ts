import { buttonClass } from './shadcn/button.ts';
import { cn } from './shadcn/utils.ts';
import {
	comboboxChip,
	comboboxChipInput,
	comboboxChipRemove,
	comboboxChips
} from './shadcn/vega/combobox.ts';
import { selectTrigger } from './shadcn/vega/select.ts';

export { selectIcon as SELECT_ICON, selectValue as SELECT_TEXT } from './shadcn/vega/select.ts';

export const TRIGGER = cn(selectTrigger, 'w-full');

export const CHIPS = cn(comboboxChips, 'w-full min-w-0 cursor-text');

export const CHIP = cn(comboboxChip, 'max-w-full min-w-0');

export const CHIP_REMOVE = buttonClass({
	variant: 'ghost',
	size: 'icon-xs',
	class: comboboxChipRemove
});

export const CHIP_INPUT = comboboxChipInput;
