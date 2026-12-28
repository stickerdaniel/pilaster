import type { IconData } from './icon.ts';

export const CameraIcon: IconData = [
	[
		'path',
		{
			d: 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z'
		}
	],
	['circle', { cx: '12', cy: '13', r: '3' }]
];
export const DownloadIcon: IconData = [
	['path', { d: 'M12 15V3' }],
	['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
	['path', { d: 'm7 10 5 5 5-5' }]
];
export const ImageIcon: IconData = [
	['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2' }],
	['circle', { cx: '9', cy: '9', r: '2' }],
	['path', { d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' }]
];
export const ImagePlusIcon: IconData = [
	['path', { d: 'M16 5h6' }],
	['path', { d: 'M19 2v6' }],
	['path', { d: 'M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5' }],
	['path', { d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' }],
	['circle', { cx: '9', cy: '9', r: '2' }]
];
export const UndoIcon: IconData = [
	['path', { d: 'M9 14 4 9l5-5' }],
	['path', { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' }]
];
