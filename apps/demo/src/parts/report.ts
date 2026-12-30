import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

export const PartsReport = Records.Work('PartsReport', {
	right: MayOpenRooms,
	title: 'Write parts report',
	submit: 'Write report',
	gives: 'file'
});
