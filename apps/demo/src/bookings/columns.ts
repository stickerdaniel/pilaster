import type { Html } from 'effect/ui/html';
import { Avatar, Badge, ClippedText, type BadgeVariant, type Column } from '#repo/ui';
import type { BookingRow } from '../queries.ts';
import type { BookingState } from './actions.ts';
import { dayAndTime, initialsOf } from './format.ts';

export const STATUSES: Readonly<
	Record<BookingState, { readonly label: string; readonly variant: BadgeVariant }>
> = {
	requested: { label: 'Requested', variant: 'warning' },
	confirmed: { label: 'Confirmed', variant: 'success' },
	declined: { label: 'Declined', variant: 'destructive' },
	canceled: { label: 'Canceled', variant: 'secondary' },
	removed: { label: 'Removed', variant: 'secondary' }
};

export const StatusBadge = <Msg>(h: Html.H<Msg>, status: BookingState) =>
	Badge(h, { variant: STATUSES[status].variant }).children(STATUSES[status].label);

export const bookingColumns: ReadonlyArray<Column<BookingRow, 'start' | 'end'>> = [
	{
		id: 'code',
		title: 'Code',
		width: 80,
		skeleton: 'text',
		cell: (h, { code }) => ClippedText(h, code)
	},
	{
		id: 'room',
		title: 'Room',
		width: 150,
		skeleton: 'text',
		cell: (h, { room }) => ClippedText(h, room)
	},
	{
		id: 'person',
		title: 'Person',
		width: 200,
		skeleton: 'avatar',
		cell: (h, { person }) =>
			h.div
				.class('flex min-w-0 items-center gap-2')
				.children(
					Avatar(h, { fallback: initialsOf(person) }),
					h.div.class('min-w-0 flex-1 font-medium').children(ClippedText(h, person))
				)
	},
	{
		id: 'team',
		title: 'Team',
		width: 120,
		skeleton: 'text',
		cell: (h, { team }) => ClippedText(h, team)
	},
	{
		id: 'start',
		title: 'Start',
		width: 170,
		sort: 'start',
		skeleton: 'text',
		cell: (h, { start }) => ClippedText(h, dayAndTime(start))
	},
	{
		id: 'end',
		title: 'End',
		width: 170,
		sort: 'end',
		skeleton: 'text',
		cell: (h, { end }) => ClippedText(h, dayAndTime(end))
	},
	{
		id: 'status',
		title: 'Status',
		width: 110,
		skeleton: 'badge',
		cell: (h, { status }) => StatusBadge(h, status)
	}
];
