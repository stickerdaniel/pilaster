import { Avatar, Badge, ClippedText, type BadgeVariant, type Column } from '#repo/ui';
import type { BookingStatus } from '../booking.ts';
import type { BookingRow } from '../queries.ts';

export const STATUSES: Readonly<
	Record<BookingStatus, { readonly label: string; readonly variant: BadgeVariant }>
> = {
	requested: { label: 'Requested', variant: 'warning' },
	confirmed: { label: 'Confirmed', variant: 'success' },
	declined: { label: 'Declined', variant: 'destructive' },
	canceled: { label: 'Canceled', variant: 'secondary' }
};

const time = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });

const initialsOf = (name: string) => {
	const words = name.trim().split(/\s+/);
	return [words[0], words.length > 1 ? words.at(-1) : undefined]
		.map((word) => Array.from(word ?? '')[0] ?? '')
		.join('')
		.toUpperCase();
};

export const bookingColumns: ReadonlyArray<Column<BookingRow, 'start' | 'end'>> = [
	{
		id: 'code',
		title: 'Code',
		width: 90,
		skeleton: 'text',
		cell: (h, { code }) => ClippedText(h, code)
	},
	{
		id: 'room',
		title: 'Room',
		width: 160,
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
		width: 180,
		sort: 'start',
		skeleton: 'text',
		cell: (h, { start }) => ClippedText(h, time.format(start))
	},
	{
		id: 'end',
		title: 'End',
		width: 180,
		sort: 'end',
		skeleton: 'text',
		cell: (h, { end }) => ClippedText(h, time.format(end))
	},
	{
		id: 'status',
		title: 'Status',
		width: 110,
		skeleton: 'badge',
		cell: (h, { status }) =>
			Badge(h, { variant: STATUSES[status].variant }).children(STATUSES[status].label)
	}
];
