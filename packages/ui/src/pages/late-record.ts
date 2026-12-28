import { Component } from 'effect/ui';
import type { AnyAction } from '#repo/core/internal';
import type { Kit } from './kit.ts';
import type { AnyRoutes } from './routes.ts';

const load = () => import('./record.ts');

export const lateRecordOf = (kit: Kit, routes: AnyRoutes) => {
	const { create, update, resource } = kit;
	const { resourceName, calendar, list, title } = resource;
	const RecordPage = Component.lazy(`${resourceName}Record`, () =>
		load().then(({ recordPageOf }) => recordPageOf(kit))
	);
	const formWith = (parts: boolean, files: boolean) =>
		Component.lazy(
			`${resourceName}Form${parts ? 'WithParts' : ''}${files ? 'WithFiles' : ''}`,
			() =>
				Promise.all([
					load(),
					parts ? import('./part-lines.ts') : undefined,
					files ? import('../files/form-files.ts') : undefined
				]).then(([{ recordFormOf }, lines, held]) => {
					const files = held?.filesFor(kit);
					return recordFormOf(kit, lines?.linesFor(kit, files), files);
				})
		);
	const forms = new Map<string, ReturnType<typeof formWith>>();
	const formFor = (...actions: ReadonlyArray<AnyAction | undefined>) => {
		const inputs = actions.flatMap((action) => (action ? Object.values(kit.inputs(action)) : []));
		const parts = inputs.some((input) => input.parts);
		const files = inputs.some(({ kind, columns }) =>
			[kind, ...columns.map((column) => column.kind)].includes('file')
		);
		const name = `${parts} ${files}`;
		const form = forms.get(name) ?? formWith(parts, files);
		forms.set(name, form);
		return form;
	};
	const Form = formFor();
	return {
		CalendarPage:
			calendar &&
			Component.lazy(`${resourceName}Calendar`, () =>
				Promise.all([
					import('./calendar-page.ts'),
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
