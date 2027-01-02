import type { Html } from 'effect/ui/html';
import { DrawerContent as PlainDrawerContent, type DrawerParts } from './shadcn/drawer.ts';
import { cn } from './shadcn/utils.ts';

const ON_KEYBOARD =
	'data-[swipe-direction=down]:bottom-(--drawer-keyboard-inset,0px) data-[swipe-axis=y]:[--drawer-content-max-height:min(100dvh-6rem,100dvh-var(--drawer-keyboard-inset,0px)-0.75rem)]';
const AT_REST = '[--background:var(--popover)] [--drawer-swipe-progress:0]';
const AS_HIGH_AS_ITS_CONTENT = '[--drawer-content-height:calc-size(auto,round(up,size,1px))]';
const CLEAR = 'bg-transparent supports-backdrop-filter:backdrop-blur-none';

export const DrawerContent = <Msg>(
	h: Html.H<Msg>,
	drawer: DrawerParts,
	{
		dims = true,
		class: own,
		label
	}: { readonly dims?: boolean; readonly class?: string; readonly label?: string } = {}
) =>
	PlainDrawerContent(h, drawer, {
		class: cn(ON_KEYBOARD, AT_REST, AS_HIGH_AS_ITS_CONTENT, own),
		label,
		...(!dims && { overlay: CLEAR })
	});
