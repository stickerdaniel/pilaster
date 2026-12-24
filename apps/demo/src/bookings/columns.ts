import type { Column } from '#repo/ui';
import type { BookingRow } from '../queries.ts';
import { bookingFields } from './fields.ts';

const { code, roomId, personId, teamId, start, end, status } = bookingFields;

type BookingColumn = Column<BookingRow, 'start' | 'end'>;

const column = (
	{ id, title, skeleton }: Pick<BookingColumn, 'id' | 'title' | 'skeleton'>,
	width: number,
	cell: BookingColumn['cell']
) => ({ id, title, skeleton, width, cell });

export const bookingColumns: readonly BookingColumn[] = [
	column(code, 80, (h, booking) => code.cell(h, { value: booking.code })),
	column(roomId, 150, (h, booking) =>
		roomId.cell(h, { value: booking.roomId, label: booking.room })
	),
	column(personId, 200, (h, booking) =>
		personId.cell(h, { value: booking.personId, label: booking.person })
	),
	column(teamId, 120, (h, booking) =>
		teamId.cell(h, { value: booking.teamId, label: booking.team })
	),
	{ ...column(start, 170, (h, booking) => start.cell(h, { value: booking.start })), sort: 'start' },
	{ ...column(end, 170, (h, booking) => end.cell(h, { value: booking.end })), sort: 'end' },
	column(status, 110, (h, booking) => status.cell(h, { value: booking.status }))
];
