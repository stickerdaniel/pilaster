import { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { Board, Setup } from './kit.ts';
import { HEADING, PAGE } from './parts.ts';

export const dashboardOf = (setup: Setup, boards: readonly Board[]) =>
	Component.lazy('Dashboard', () =>
		import('./dashboard-page.ts').then(({ dashboardPageOf }) => dashboardPageOf(setup, boards))
	);
export type DashboardPage = ReturnType<typeof dashboardOf>;

export const dashboardFallback = <Msg>(h: Html.H<Msg>, title: string, hasFailed: boolean) =>
	h.div
		.class(PAGE)
		.children(
			h.h1.class(`${HEADING} flex min-h-9 items-center`).attr('tabindex', '-1').children(title),
			hasFailed &&
				h.p
					.class('text-muted-foreground')
					.attr('role', 'alert')
					.children('This page did not arrive. Reload it to try again.')
		);
