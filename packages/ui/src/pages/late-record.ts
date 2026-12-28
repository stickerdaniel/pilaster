import { Component } from 'effect/ui';
import type { AnyAction } from '#repo/core/internal';
import { loadCells } from '../cells/late-cells.ts';
import type { Kit } from './kit.ts';
import type { AnyRoutes } from './routes.ts';

const load = () => import('./record.ts');

export const lateRecordOf = (kit: Kit, routes: AnyRoutes) => {
	const { create, update, resource } = kit;
	const { resourceName, calendar, list, title } = resource;
	const RecordPage = Component.lazy(`${resourceName}Record`, () =>
		load().then(({ recordPageOf }) => recordPageOf(kit))
	);
	const Form = Component.lazy(`${resourceName}Form`, () =>
		load().then(({ recordFormOf }) => recordFormOf(kit))
	);
	const FormWithParts = Component.lazy(`${resourceName}FormWithParts`, () =>
		Promise.all([load(), import('./part-lines.ts')]).then(([{ recordFormOf }, { linesFor }]) =>
			recordFormOf(kit, linesFor(kit))
		)
	);
	const formFor = (...actions: ReadonlyArray<AnyAction | undefined>) =>
		actions.some((action) => action && Object.values(kit.inputs(action)).some(({ parts }) => parts))
			? FormWithParts
			: Form;
	return {
		CalendarPage:
			calendar &&
			Component.lazy(`${resourceName}Calendar`, () =>
				Promise.all([
					import('./calendar-page.ts'),
					loadCells(),
					kit.load([...list, title, ...calendar.name, ...Object.keys(calendar.outlined)])
				]).then(([{ calendarPageOf }]) => calendarPageOf(kit, calendar, routes))
			),
		RecordPage,
		formFor,
		preloadForms: () =>
			Promise.all(
				[Form, formFor(create, update, ...resource.actions)].map((form) => form.preload())
			)
	};
};
export type LateRecord = ReturnType<typeof lateRecordOf>;
