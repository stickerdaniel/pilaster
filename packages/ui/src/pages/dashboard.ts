import { Component } from 'effect/ui';
import type { Board, Setup } from './kit.ts';

export const dashboardOf = (setup: Setup, boards: readonly Board[]) =>
	Component.lazy('Dashboard', () =>
		import('./dashboard-page.ts').then(({ dashboardPageOf }) => dashboardPageOf(setup, boards))
	);
export type DashboardPage = ReturnType<typeof dashboardOf>;
