import * as Admin from '#repo/core';
import { Bookings } from './bookings/Bookings.ts';
import { Repairs } from './repairs/Repairs.ts';

export class ToConfirm extends Admin.Metric('ToConfirm', {
	of: Bookings,
	title: 'Bookings to confirm',
	filters: { status: ['requested'], end: ['upcoming'] }
}) {}

export class OpenRepairs extends Admin.Metric('OpenRepairs', { of: Repairs }) {}

export class Held extends Admin.Metric('Held', {
	of: Bookings,
	title: 'Bookings held',
	help: 'Confirmed bookings that ended in the chosen days.',
	filters: { status: ['confirmed'] },
	period: 'end',
	better: 'more'
}) {}

export class Declined extends Admin.Metric('Declined', {
	of: Bookings,
	title: 'Declined bookings',
	filters: { status: ['declined'] },
	period: 'end',
	better: 'less'
}) {}

export class PerRoom extends Admin.Metric('PerRoom', {
	of: Bookings,
	title: 'Bookings held per room',
	filters: { status: ['confirmed'] },
	period: 'end',
	by: 'roomId'
}) {}

export class Overview extends Admin.Dashboard('Overview', {
	title: 'Dashboard',
	metrics: [ToConfirm, OpenRepairs, Held, Declined, PerRoom],
	startsWith: 'last 30 days'
}) {}
