import type { IconData } from './icon.ts';

export const ArrowRightIcon: IconData = [
	['path', { d: 'M5 12h14' }],
	['path', { d: 'm12 5 7 7-7 7' }]
];

export const CalendarRangeIcon: IconData = [
	['path', { d: 'M8 2v3' }],
	['path', { d: 'M16 2v3' }],
	['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }],
	['path', { d: 'M3 9h18' }],
	['path', { d: 'M17 13h-6' }],
	['path', { d: 'M13 17H7' }],
	['path', { d: 'M7 13h.01' }],
	['path', { d: 'M17 17h.01' }]
];

export const CircleQuestionMarkIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['path', { d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' }],
	['path', { d: 'M12 17h.01' }]
];

export const TrendingDownIcon: IconData = [
	['path', { d: 'M16 17h6v-6' }],
	['path', { d: 'm22 17-8.5-8.5-5 5L2 7' }]
];

export const TrendingUpIcon: IconData = [
	['path', { d: 'M16 7h6v6' }],
	['path', { d: 'm22 7-8.5 8.5-5-5L2 17' }]
];

export const ZapIcon: IconData = [
	[
		'path',
		{
			d: 'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z'
		}
	]
];
