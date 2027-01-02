import { cn } from './shadcn/utils.ts';
import { dropdownMenuContent } from './shadcn/vega/dropdown-menu.ts';

export {
	dropdownMenuItem as MENU_ITEM,
	dropdownMenuLabel as MENU_HEADING,
	dropdownMenuPositioner as MENU_POSITIONER,
	dropdownMenuRadioItem as MENU_RADIO_ITEM,
	dropdownMenuRadioItemIndicator as MENU_RADIO_MARK,
	dropdownMenuSeparator as MENU_SEPARATOR
} from './shadcn/vega/dropdown-menu.ts';

export const MENU_POPUP = cn(dropdownMenuContent, 'w-auto text-left');
