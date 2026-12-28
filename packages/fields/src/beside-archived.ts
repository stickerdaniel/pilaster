import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { ArchivedBadge } from '#repo/components/internal';

export const besideArchived = <Msg, R = never>(h: Html.H<Msg>, name: View.Content<Msg, R>) =>
	h.div.class('flex flex-wrap items-center gap-x-2 gap-y-1').children(name, ArchivedBadge(h));
