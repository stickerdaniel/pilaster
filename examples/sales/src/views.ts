import type { IconData } from 'pilaster/shadcn';
import type { ViewsOf } from 'pilaster/ui';
import type { ShopAdmin } from './shop.ts';

const cart: IconData = [
	['circle', { cx: '8', cy: '21', r: '1' }],
	['circle', { cx: '19', cy: '21', r: '1' }],
	[
		'path',
		{ d: 'M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12' }
	]
];
const users: IconData = [
	['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }],
	['circle', { cx: '9', cy: '7', r: '4' }],
	['path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' }],
	['path', { d: 'M16 3.13a4 4 0 0 1 0 7.75' }]
];
const box: IconData = [
	[
		'path',
		{
			d: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z'
		}
	],
	['path', { d: 'm3.3 7 8.7 5 8.7-5' }],
	['path', { d: 'M12 22V12' }]
];
const ticket: IconData = [
	[
		'path',
		{
			d: 'M2 9a3 3 0 1 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 1 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z'
		}
	],
	['path', { d: 'M9 9h.01' }],
	['path', { d: 'm15 9-6 6' }],
	['path', { d: 'M15 15h.01' }]
];

export const views: ViewsOf<typeof ShopAdmin> = {
	Orders: { icon: cart },
	Customers: { icon: users },
	Products: { icon: box },
	Coupons: { icon: ticket }
};
