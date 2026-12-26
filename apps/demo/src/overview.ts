import * as Admin from '#repo/core';
import { Bookings } from './bookings/Bookings.ts';

export class ToConfirm extends Admin.Metric('ToConfirm', {
	of: Bookings,
	title: 'Bookings to confirm',
	filters: { status: 'requested', end: 'upcoming' }
}) {}

export class Held extends Admin.Metric('Held', {
	of: Bookings,
	title: 'Bookings held',
	filters: { status: 'confirmed' },
	period: 'end',
	better: 'more'
}) {}

export class Declined extends Admin.Metric('Declined', {
	of: Bookings,
	title: 'Declined bookings',
	filters: { status: 'declined' },
	period: 'end',
	better: 'less'
}) {}

export class PerRoom extends Admin.Metric('PerRoom', {
	of: Bookings,
	title: 'Bookings held per room',
	filters: { status: 'confirmed' },
	period: 'end',
	by: 'roomId'
}) {}

export class Overview extends Admin.Dashboard('Overview', {
	metrics: [ToConfirm, Held, Declined, PerRoom],
	startsWith: 'last 30 days'
}) {}
