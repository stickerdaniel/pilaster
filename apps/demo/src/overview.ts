import * as Admin from '#repo/core';
import { Bookings } from './bookings/Bookings.ts';
import { Parts } from './parts/Parts.ts';
import { Overdue, Repairs } from './repairs/Repairs.ts';

export class ToConfirm extends Admin.Metric('ToConfirm', {
	of: Bookings,
	title: 'Future requests',
	help: 'Requested bookings whose time is not over yet. The menu counts the past ones too.',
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

export class HeldPerDay extends Admin.Metric('HeldPerDay', {
	of: Bookings,
	title: 'Bookings held over time',
	filters: { status: ['confirmed'] },
	period: 'end',
	better: 'more',
	trend: true
}) {}

class PerStatus extends Admin.Metric('PerStatus', {
	of: Bookings,
	title: 'Bookings per status',
	period: 'end',
	by: 'status'
}) {}

export class RepairCost extends Admin.Metric('RepairCost', {
	of: Repairs,
	title: 'Coins for repairs',
	help: 'The cost of all repairs, open and done.',
	helpLink: { title: 'House rules', href: '/house-rules' },
	sum: 'cost',
	goal: 10_000
}) {}

export class CostPerRoom extends Admin.Metric('CostPerRoom', {
	of: Repairs,
	title: 'Coins for repairs per room',
	sum: 'cost',
	by: 'roomId'
}) {}

export class PartPrice extends Admin.Metric('PartPrice', {
	of: Parts,
	title: 'Average price of a part',
	average: 'price'
}) {}

export class Overview extends Admin.Dashboard('Overview', {
	title: 'Dashboard',
	metrics: [
		ToConfirm,
		OpenRepairs,
		Held,
		Declined,
		RepairCost,
		PartPrice,
		HeldPerDay,
		PerRoom,
		PerStatus,
		CostPerRoom
	],
	lists: [Overdue],
	periods: [
		'today',
		'yesterday',
		'this week',
		'this month',
		'this quarter',
		'this year',
		'last 7 days',
		'last 30 days',
		'last 90 days',
		'last 12 months'
	],
	startsWith: 'last 30 days'
}) {}
