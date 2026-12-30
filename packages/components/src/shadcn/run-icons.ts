import type { IconData } from './icon.ts';

export const CircleStopIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['rect', { x: '9', y: '9', width: '6', height: '6', rx: '1' }]
];

export const ClockIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['path', { d: 'M12 6v6l4 2' }]
];

export const ListChecksIcon: IconData = [
	['path', { d: 'M13 5h8' }],
	['path', { d: 'M13 12h8' }],
	['path', { d: 'M13 19h8' }],
	['path', { d: 'm3 17 2 2 4-4' }],
	['path', { d: 'm3 7 2 2 4-4' }]
];
