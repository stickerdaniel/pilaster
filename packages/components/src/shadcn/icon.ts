import type { Html } from 'effect/ui/html';

export type IconData = ReadonlyArray<readonly [string, Readonly<Record<string, string>>]>;

export const ArchiveIcon: IconData = [
	['rect', { x: '2', y: '3', width: '20', height: '5', rx: '1' }],
	['path', { d: 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8' }],
	['path', { d: 'M10 12h4' }]
];
export const ArrowDownIcon: IconData = [
	['path', { d: 'M12 5v14' }],
	['path', { d: 'm19 12-7 7-7-7' }]
];
export const ArrowRightIcon: IconData = [
	['path', { d: 'M5 12h14' }],
	['path', { d: 'm12 5 7 7-7 7' }]
];
export const ArrowUpIcon: IconData = [
	['path', { d: 'm5 12 7-7 7 7' }],
	['path', { d: 'M12 19V5' }]
];
export const ArrowUpDownIcon: IconData = [
	['path', { d: 'm21 16-4 4-4-4' }],
	['path', { d: 'M17 20V4' }],
	['path', { d: 'm3 8 4-4 4 4' }],
	['path', { d: 'M7 4v16' }]
];
export const BoldIcon: IconData = [
	['path', { d: 'M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8' }]
];
export const CalendarClockIcon: IconData = [
	['path', { d: 'M16 14v2.2l1.6 1' }],
	['path', { d: 'M16 2v4' }],
	['path', { d: 'M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5' }],
	['path', { d: 'M3 10h5' }],
	['path', { d: 'M8 2v4' }],
	['circle', { cx: '16', cy: '16', r: '6' }]
];
export const CalendarDaysIcon: IconData = [
	['path', { d: 'M8 2v3' }],
	['path', { d: 'M16 2v3' }],
	['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }],
	['path', { d: 'M3 9h18' }],
	['path', { d: 'M8 13h.01' }],
	['path', { d: 'M12 13h.01' }],
	['path', { d: 'M16 13h.01' }],
	['path', { d: 'M8 17h.01' }],
	['path', { d: 'M12 17h.01' }],
	['path', { d: 'M16 17h.01' }]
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
export const CameraIcon: IconData = [
	[
		'path',
		{
			d: 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z'
		}
	],
	['circle', { cx: '12', cy: '13', r: '3' }]
];
export const CheckIcon: IconData = [['path', { d: 'M20 6 9 17l-5-5' }]];
export const ChevronDownIcon: IconData = [['path', { d: 'm6 9 6 6 6-6' }]];
export const ChevronLeftIcon: IconData = [['path', { d: 'm15 18-6-6 6-6' }]];
export const ChevronRightIcon: IconData = [['path', { d: 'm9 18 6-6-6-6' }]];
export const ChevronUpIcon: IconData = [['path', { d: 'm18 15-6-6-6 6' }]];
export const ChevronsLeftIcon: IconData = [
	['path', { d: 'm11 17-5-5 5-5' }],
	['path', { d: 'm18 17-5-5 5-5' }]
];
export const ChevronsRightIcon: IconData = [
	['path', { d: 'm6 17 5-5-5-5' }],
	['path', { d: 'm13 17 5-5-5-5' }]
];
export const ChevronsUpDownIcon: IconData = [
	['path', { d: 'm7 15 5 5 5-5' }],
	['path', { d: 'm7 9 5-5 5 5' }]
];
export const CircleAlertIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['path', { d: 'M12 8v4' }],
	['path', { d: 'M12 16h.01' }]
];
export const CircleStopIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['rect', { x: '9', y: '9', width: '6', height: '6', rx: '1' }]
];
export const ClockIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['path', { d: 'M12 6v6l4 2' }]
];
export const CircleDashedIcon: IconData = [
	['path', { d: 'M10.1 2.182a10 10 0 0 1 3.8 0' }],
	['path', { d: 'M13.9 21.818a10 10 0 0 1-3.8 0' }],
	['path', { d: 'M17.609 3.721a10 10 0 0 1 2.69 2.7' }],
	['path', { d: 'M2.182 13.9a10 10 0 0 1 0-3.8' }],
	['path', { d: 'M20.279 17.609a10 10 0 0 1-2.7 2.69' }],
	['path', { d: 'M21.818 10.1a10 10 0 0 1 0 3.8' }],
	['path', { d: 'M3.721 6.391a10 10 0 0 1 2.7-2.69' }],
	['path', { d: 'M6.391 20.279a10 10 0 0 1-2.69-2.7' }]
];
export const CircleQuestionMarkIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['path', { d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' }],
	['path', { d: 'M12 17h.01' }]
];
export const CircleCheckIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '10' }],
	['path', { d: 'm9 12 2 2 4-4' }]
];
export const DoorOpenIcon: IconData = [
	['path', { d: 'M10 21H2' }],
	['path', { d: 'M10 3H7a2 2 0 00-2 2v16' }],
	['path', { d: 'M14 12h.01' }],
	['path', { d: 'M19 21V5a2 2 0 00-1.675-1.974l-6.163-1.013A1 1 0 0010 3v18a1 1 0 001.124.992z' }],
	['path', { d: 'M22 21h-3' }]
];
export const DownloadIcon: IconData = [
	['path', { d: 'M12 15V3' }],
	['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
	['path', { d: 'm7 10 5 5 5-5' }]
];
export const GripVerticalIcon: IconData = [
	['circle', { cx: '9', cy: '12', r: '1' }],
	['circle', { cx: '9', cy: '5', r: '1' }],
	['circle', { cx: '9', cy: '19', r: '1' }],
	['circle', { cx: '15', cy: '12', r: '1' }],
	['circle', { cx: '15', cy: '5', r: '1' }],
	['circle', { cx: '15', cy: '19', r: '1' }]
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
export const ItalicIcon: IconData = [
	['line', { x1: '19', x2: '10', y1: '4', y2: '4' }],
	['line', { x1: '14', x2: '5', y1: '20', y2: '20' }],
	['line', { x1: '15', x2: '9', y1: '4', y2: '20' }]
];
export const ExternalLinkIcon: IconData = [
	['path', { d: 'M15 3h6v6' }],
	['path', { d: 'M10 14 21 3' }],
	['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }]
];
export const LayoutDashboardIcon: IconData = [
	['rect', { width: '7', height: '9', x: '3', y: '3', rx: '1' }],
	['rect', { width: '7', height: '5', x: '14', y: '3', rx: '1' }],
	['rect', { width: '7', height: '9', x: '14', y: '12', rx: '1' }],
	['rect', { width: '7', height: '5', x: '3', y: '16', rx: '1' }]
];
export const LinkIcon: IconData = [
	['path', { d: 'm11 6 1.5-1.5a5 5 0 018.415 3.51A5 5 0 0119.5 11.5L18 13' }],
	['path', { d: 'm13 18-1.5 1.5a5 5 0 01-8.415-3.51A5 5 0 014.5 12.5L6 11' }],
	['path', { d: 'm9 15 6-6' }]
];
export const ListChecksIcon: IconData = [
	['path', { d: 'M13 5h8' }],
	['path', { d: 'M13 12h8' }],
	['path', { d: 'M13 19h8' }],
	['path', { d: 'm3 17 2 2 4-4' }],
	['path', { d: 'm3 7 2 2 4-4' }]
];
export const ListFilterIcon: IconData = [
	['path', { d: 'M2 5h20' }],
	['path', { d: 'M6 12h12' }],
	['path', { d: 'M9 19h6' }]
];
export const ListIcon: IconData = [
	['path', { d: 'M3 5h.01' }],
	['path', { d: 'M3 12h.01' }],
	['path', { d: 'M3 19h.01' }],
	['path', { d: 'M8 5h13' }],
	['path', { d: 'M8 12h13' }],
	['path', { d: 'M8 19h13' }]
];
export const ListOrderedIcon: IconData = [
	['path', { d: 'M11 5h10' }],
	['path', { d: 'M11 12h10' }],
	['path', { d: 'M11 19h10' }],
	['path', { d: 'M4 4h1v5' }],
	['path', { d: 'M4 9h2' }],
	['path', { d: 'M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02' }]
];
export const LockIcon: IconData = [
	['rect', { width: '18', height: '11', x: '3', y: '11', rx: '2', ry: '2' }],
	['path', { d: 'M7 11V7a5 5 0 0 1 10 0v4' }]
];
export const LogOutIcon: IconData = [
	['path', { d: 'm16 17 5-5-5-5' }],
	['path', { d: 'M21 12H9' }],
	['path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' }]
];
export const FileTextIcon: IconData = [
	[
		'path',
		{
			d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z'
		}
	],
	['path', { d: 'M14 2v5a1 1 0 0 0 1 1h5' }],
	['path', { d: 'M10 9H8' }],
	['path', { d: 'M16 13H8' }],
	['path', { d: 'M16 17H8' }]
];
export const MapPinIcon: IconData = [
	[
		'path',
		{
			d: 'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0'
		}
	],
	['circle', { cx: '12', cy: '10', r: '3' }]
];
export const CodeXmlIcon: IconData = [
	['path', { d: 'm18 16 4-4-4-4' }],
	['path', { d: 'm6 8-4 4 4 4' }],
	['path', { d: 'm14.5 4-5 16' }]
];
export const Columns3Icon: IconData = [
	['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }],
	['path', { d: 'M9 3v18' }],
	['path', { d: 'M15 3v18' }]
];
export const CopyIcon: IconData = [
	['rect', { width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' }],
	['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }]
];
export const EllipsisVerticalIcon: IconData = [
	['circle', { cx: '12', cy: '12', r: '1' }],
	['circle', { cx: '12', cy: '5', r: '1' }],
	['circle', { cx: '12', cy: '19', r: '1' }]
];
export const MinusIcon: IconData = [['path', { d: 'M5 12h14' }]];
export const PanelLeftIcon: IconData = [
	['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }],
	['path', { d: 'M9 3v18' }]
];
export const PencilIcon: IconData = [
	[
		'path',
		{
			d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z'
		}
	],
	['path', { d: 'm15 5 4 4' }]
];
export const PlusIcon: IconData = [
	['path', { d: 'M5 12h14' }],
	['path', { d: 'M12 5v14' }]
];
export const SearchIcon: IconData = [
	['path', { d: 'm21 21-4.34-4.34' }],
	['circle', { cx: '11', cy: '11', r: '8' }]
];
export const ServerCogIcon: IconData = [
	['path', { d: 'm10.852 14.772-.383.923' }],
	['path', { d: 'M13.148 14.772a3 3 0 1 0-2.296-5.544l-.383-.923' }],
	['path', { d: 'm13.148 9.228.383-.923' }],
	['path', { d: 'm13.53 15.696-.382-.924a3 3 0 1 1-2.296-5.544' }],
	['path', { d: 'm14.772 10.852.923-.383' }],
	['path', { d: 'm14.772 13.148.923.383' }],
	['path', { d: 'M4.5 10H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-.5' }],
	['path', { d: 'M4.5 14H4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2h-.5' }],
	['path', { d: 'M6 18h.01' }],
	['path', { d: 'M6 6h.01' }],
	['path', { d: 'm9.228 10.852-.923-.383' }],
	['path', { d: 'm9.228 13.148-.923.383' }]
];
export const Table2Icon: IconData = [
	['path', { d: 'M3 9h18' }],
	['path', { d: 'M9 3v18' }],
	['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }]
];
export const Trash2Icon: IconData = [
	['path', { d: 'M10 11v6' }],
	['path', { d: 'M14 11v6' }],
	['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' }],
	['path', { d: 'M3 6h18' }],
	['path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }]
];
export const TrendingDownIcon: IconData = [
	['path', { d: 'M16 17h6v-6' }],
	['path', { d: 'm22 17-8.5-8.5-5 5L2 7' }]
];
export const TrendingUpIcon: IconData = [
	['path', { d: 'M16 7h6v6' }],
	['path', { d: 'm22 7-8.5 8.5-5-5L2 17' }]
];
export const UndoIcon: IconData = [
	['path', { d: 'M9 14 4 9l5-5' }],
	['path', { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' }]
];
export const UserPenIcon: IconData = [
	['path', { d: 'M2 21a8 8 0 0 1 10.821-7.487' }],
	[
		'path',
		{
			d: 'M21.378 16.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z'
		}
	],
	['circle', { cx: '10', cy: '8', r: '5' }]
];
export const WrenchIcon: IconData = [
	[
		'path',
		{
			d: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z'
		}
	]
];
export const XIcon: IconData = [
	['path', { d: 'M18 6 6 18' }],
	['path', { d: 'm6 6 12 12' }]
];

export const ZapIcon: IconData = [
	[
		'path',
		{
			d: 'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z'
		}
	]
];

export const Icon = <Msg>(h: Html.H<Msg>, icon: IconData, className?: string) =>
	h.svg
		.class(className ?? '')
		.attrs({
			xmlns: 'http://www.w3.org/2000/svg',
			viewBox: '0 0 24 24',
			width: '24',
			height: '24',
			fill: 'none',
			stroke: 'currentColor',
			'stroke-width': '2',
			'stroke-linecap': 'round',
			'stroke-linejoin': 'round',
			'aria-hidden': 'true'
		})
		.children(icon.map(([tag, attrs], index) => h.el(tag).key(String(index)).attrs(attrs)));
