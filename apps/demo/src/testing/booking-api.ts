import * as Domain from '@alchemy.run/domain';
import { Demo } from '../demo.ts';

export class BookingApi extends Domain.Api('DemoApi', {
	model: Demo,
	commands: [
		'SubmitBooking',
		'ChangeBooking',
		'ConfirmBooking',
		'DeclineBooking',
		'FinishBooking',
		'RepeatBooking',
		'ResendCode',
		'CancelBooking',
		'RemoveBooking'
	]
}) {}
