import { Component } from 'effect/ui';
import { Arrival } from './arrival.ts';

const menus = () => import('./menus.ts');

export const WholeMenu = Component.lazy('WholeMenu', () =>
	menus().then(({ WholeMenu }) => WholeMenu)
);
export const WholeAccountMenu = Component.lazy('WholeAccountMenu', () =>
	menus().then(({ WholeAccountMenu }) => WholeAccountMenu)
);

let isHere = false;

export const hasMenus = () => isHere;

export const LateMenus = Component.lazy('LateMenus', async () => {
	await menus();
	await Promise.all([WholeMenu, WholeAccountMenu].map((whole) => whole.preload()));
	isHere = true;
	return Arrival;
});
