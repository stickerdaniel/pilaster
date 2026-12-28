import type { Html } from 'effect/ui/html';
import { Badge } from './shadcn/badge.ts';
import { ArchiveIcon, Icon } from './shadcn/icon.ts';

export const ArchivedBadge = <Msg>(h: Html.H<Msg>) =>
	Badge(h, { variant: 'outline' }).children(Icon(h, ArchiveIcon, 'size-3'), 'Archived');
