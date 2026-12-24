import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { inputsOf, type AnyAction } from './action.ts';
import { SIZES, type Kind } from './kind.ts';
import type { AnyPanel } from './panel.ts';
import type { AnyResource } from './resource.ts';

const SHAPES = ['dialog', 'panel', 'page'] as const;
export type Shape = (typeof SHAPES)[number];

interface Declared {
	readonly inputs: readonly Kind[];
	readonly sections?: number;
}

const PANEL_FROM = 4;
const PAGE_FROM = 9;

const needsPage = ({ inputs, sections = 0 }: Declared) =>
	sections >= 2 || inputs.some((kind) => SIZES[kind] === 'wide');

export const shapeOf = (declared: Declared): Shape => {
	const { inputs } = declared;
	if (inputs.length >= PAGE_FROM || needsPage(declared)) return 'page';
	return inputs.length >= PANEL_FROM || inputs.some((kind) => SIZES[kind] === 'long')
		? 'panel'
		: 'dialog';
};

const largest = (shapes: readonly Shape[]) =>
	SHAPES.findLast((shape) => shapes.includes(shape)) ?? 'dialog';

const formsOf = (panel: AnyPanel, resource: AnyResource, action: AnyAction) => {
	const pair = [resource.create, resource.update].filter((form) => form !== undefined);
	const shared = pair.includes(action) ? pair : [action];
	const set = shared.filter(({ shape }) => shape !== undefined);
	return (set.length > 0 ? set : shared).map((form) => {
		const wanted = form.shape ?? panel.shape;
		const declared = {
			inputs: inputsOf(form, resource.schema).map(({ kind }) => kind),
			sections: Object.keys(form.sections).length
		};
		return { wanted, declared, shape: wanted === 'auto' ? shapeOf(declared) : wanted };
	});
};

export const shapeFor = (panel: AnyPanel, resource: AnyResource, action: AnyAction): Shape =>
	largest(formsOf(panel, resource, action).map(({ shape }) => shape));

const lineOf = (panel: AnyPanel, resource: AnyResource, action: AnyAction) => {
	const forms = formsOf(panel, resource, action);
	const name =
		action === resource.create || action === resource.update
			? resource.resourceName
			: `${resource.resourceName}, ${action.actionName}`;
	const count = Math.max(...forms.map(({ declared }) => declared.inputs.length));
	const pages = forms.filter(({ shape }) => shape === 'page');
	if (
		pages.length > 0 &&
		pages.every(({ wanted, declared }) => wanted === 'auto' && !needsPage(declared))
	)
		return `${name}: ${count} inputs open as a page. Set shape: "panel" to keep the side panel.`;
	const isTight = forms.some(
		({ wanted, declared }) => wanted === 'dialog' && shapeOf(declared) === 'page'
	);
	return isTight
		? `${name}: ${count} inputs do not fit the dialog that is set. Leave out shape: "dialog" to open a page.`
		: undefined;
};

export const shapeLines = (panel: AnyPanel) =>
	panel.resources.flatMap((resource) => {
		const { create, update, actions } = resource;
		const form = create ?? update;
		return [...(form ? [form] : []), ...actions].flatMap(
			(action) => lineOf(panel, resource, action) ?? []
		);
	});

export const printShapeLines = (panel: AnyPanel) =>
	Effect.forEach(shapeLines(panel), (line) => Console.warn(line), { discard: true });
