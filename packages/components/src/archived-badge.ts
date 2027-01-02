import type { Html } from 'effect/ui/html';
import { Badge } from './status-badge.ts';
import { ArchiveIcon, Icon } from './shadcn/icon.ts';

export const ArchivedBadge = <Msg>(h: Html.H<Msg>) =>
	Badge(h, { variant: 'outline' }).children(Icon(h, ArchiveIcon), 'Archived');
