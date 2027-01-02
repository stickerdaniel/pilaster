import { Component } from 'effect/ui';
import { loadChoosing } from '#repo/components/internal';
import type { AnyAction } from '#repo/core/internal';
import { loadInputs, type AnyBoundField } from '#repo/fields/internal';
import { loadDrawerHere } from '../action/late-drawer.ts';
import { loadCells } from '../cells/late-cells.ts';
import { weighs, type Kit } from './kit.ts';
import { loadSwitchFor } from './late-languages.ts';
import { loadUseFor } from './late-use.ts';
import { linkKindsAt } from './link-kinds.ts';
import type { AnyRoutes } from './routes.ts';

const load = () => import('./record.ts');
export const loadAdding = () => import('./adding.ts').catch(() => undefined);
const loadFiles = (isNeeded: boolean) => (isNeeded ? import('../files/late-files.ts') : undefined);

const holdsFile = (fields: readonly AnyBoundField[]): boolean =>
	fields.some(({ kind, columns }) => kind === 'file' || holdsFile(columns));
const PICKS_SEVERAL = ['choices', 'relations', 'tags'];
const picksSeveral = ({ kind, columns }: AnyBoundField): boolean =>
	PICKS_SEVERAL.includes(kind) || columns.some(picksSeveral);
const isFile = ({ parts, columns }: AnyBoundField) =>
	holdsFile(columns.filter(({ id }) => id === parts?.title));

export const lateRecordOf = (kit: Kit, routes: AnyRoutes) => {
	const { create, update, resource } = kit;
	const { resourceName, calendar, imports, list, title, detail } = resource;
	const loadLinks = async () =>
		resource.between && (await import('./link-panel.ts')).linkPanelOf(kit);
	const linkKinds = linkKindsAt(kit);
	const holdsSecret =
		resource.reveals !== undefined && detail.some((id) => kit.field(id).kind === 'secret');
	const RecordPage = Component.lazy(`${resourceName}Record`, () =>
		Promise.all([
			load(),
			loadFiles(holdsFile(detail.map(kit.field))),
			kit.numbers.record.length > 0 ? import('./numbers.ts') : undefined,
			linkKinds.length > 0 ? import('./linked-history.ts') : undefined,
			holdsSecret ? import('./secret-value.ts') : undefined,
			loadUseFor({ schema: resource.schema }),
			...linkKinds.map((link) => kit.setup.bound.load(link))
		]).then(([{ recordPageOf }, held, numbers, linked, secrets]) =>
			recordPageOf(
				kit,
				held?.recordFileOf(kit),
				numbers && (() => numbers.numbersOf(kit, routes, 'record')),
				linked?.linkedHistoryOf(kit),
				secrets?.secretValueOf(kit)
			)
		)
	);
	const formWith = (
		kind: string,
		parts: boolean,
		files: boolean,
		several: boolean,
		copies: boolean,
		picks: boolean,
		loadLanguages: ReturnType<typeof loadSwitchFor>,
		leaving?: AnyAction
	) =>
		Component.lazy(`${resourceName}Form${kind}`, () =>
			Promise.all([
				load(),
				parts ? import('./part-lines.ts') : undefined,
				loadFiles(files),
				several ? import('./file-lines.ts') : undefined,
				leaving && import('./hanging.ts').then(({ hangingOf }) => hangingOf(kit, leaving)),
				loadLinks(),
				copies ? import('./copied.ts') : undefined,
				loadUseFor(resource),
				loadLanguages?.(),
				picks && loadInputs(),
				loadDrawerHere()
			]).then(([{ recordFormOf }, lines, held, rows, hangs, links, copied]) => {
				const files = held?.filesFor(kit);
				const linesFor = lines?.linesFor(kit, files, rows?.severalFilesOf(kit));
				return recordFormOf(kit, linesFor, files, undefined, hangs, links, copied?.copiedFrom);
			})
		);
	const forms: Record<string, ReturnType<typeof formWith>> = {};
	const formFor = (...actions: ReadonlyArray<AnyAction | undefined>) => {
		const inputs = actions.flatMap((action) => (action ? Object.values(kit.inputs(action)) : []));
		const parts = inputs.some((input) => input.parts);
		const files = holdsFile(inputs);
		const several = inputs.some(isFile);
		const copies = resource.copies && actions.includes(create);
		const picks = inputs.some(picksSeveral);
		const loadLanguages = loadSwitchFor(kit, inputs);
		const leaving =
			actions.length === 1 ? actions.find((action) => action && weighs(action)) : undefined;
		const held = several ? 'WithSeveralFiles' : files ? 'WithFiles' : '';
		const kind = `${parts ? 'WithParts' : ''}${held}${copies ? 'WithCopies' : ''}${picks ? 'WithPickers' : ''}${loadLanguages ? 'WithLanguages' : ''}${leaving?.actionName ?? ''}`;
		return (forms[kind] ??= formWith(
			kind,
			parts,
			files,
			several,
			copies,
			picks,
			loadLanguages,
			leaving
		));
	};
	const Form = formFor();
	return {
		CalendarPage:
			calendar &&
			Component.lazy(`${resourceName}Calendar`, () =>
				Promise.all([
					import('./calendar-page.ts'),
					loadCells(),
					loadLinks(),
					create && loadSwitchFor(kit, Object.values(kit.inputs(create)))?.(),
					kit.load([...list, title, ...calendar.name, ...Object.keys(calendar.outlined)])
				]).then(([{ calendarPageOf }, , links]) => calendarPageOf(kit, calendar, routes, links))
			),
		ImportPage:
			imports &&
			Component.lazy(`${resourceName}Import`, () =>
				Promise.all([
					import('../import/page.ts'),
					loadChoosing(),
					kit.load(Object.keys(resource.schema.fields))
				]).then(([{ importPageOf }]) => importPageOf(kit, routes))
			),
		RecordPage,
		formFor,
		preloadForms: () =>
			Promise.all([
				...[Form, formFor(create, update, ...resource.actions)].map((form) => form.preload()),
				linkKinds.length > 0 && loadInputs()
			])
	};
};
export type LateRecord = ReturnType<typeof lateRecordOf>;
