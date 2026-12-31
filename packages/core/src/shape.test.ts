import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { afterEach, expect, test, vi } from 'vitest';
import * as Admin from './internal.ts';
import type { Sections, SectionsInUse } from './sections.ts';
import { command, Item, MayEnter, reads } from './testing/loans.ts';

afterEach(() => vi.restoreAllMocks());

const short = (count: number) => Array.from({ length: count }, (): Admin.Size => 'short');
const types = { text: { size: 'short' }, markdown: { size: 'wide' } } as const;

type Row = [name: string, inputs: readonly Admin.Size[], sections: number, shape: Admin.Shape];

test.each<Row>([
	['nothing', [], 0, 'dialog'],
	['three short inputs', short(3), 0, 'dialog'],
	['three short inputs in one section', short(3), 1, 'dialog'],
	['four short inputs', short(4), 0, 'panel'],
	['eight short inputs', short(8), 0, 'panel'],
	['nine short inputs', short(9), 0, 'page'],
	['two sections', short(2), 2, 'page'],
	['one long input', ['long'], 0, 'panel'],
	['one wide input', ['wide'], 0, 'page'],
	['a wide input beside a long one', ['long', 'wide'], 0, 'page']
])('%s opens in the right shape', (_, inputs, sections, shape) => {
	expect(Admin.shapeOf({ inputs, sections })).toBe(shape);
});

const fields = (count: number, schema: Schema.Constraint = Schema.String) =>
	Object.fromEntries(Array.from({ length: count }, (_, index) => [`input${index}`, schema]));

const itemsWith = (
	create: { readonly count: number; readonly shape?: Admin.Shape; readonly wide?: boolean },
	update: { readonly count: number; readonly shape?: Admin.Shape },
	shape?: Admin.Shape
) => {
	const wide = Schema.String.annotate({ admin: { kind: 'markdown' } });
	const Items = Admin.Resource('Items', {
		schema: Item,
		right: MayEnter,
		reads,
		title: 'name',
		create: Admin.Action('Add', {
			command: command('AddItem', fields(create.count, create.wide ? wide : undefined)),
			right: MayEnter,
			title: 'Add item',
			shape: create.shape
		}),
		update: Admin.Action('Edit', {
			command: command('EditItem', { id: Schema.String, ...fields(update.count) }),
			right: MayEnter,
			title: 'Edit',
			on: Item,
			given: { id: 'id' },
			shape: update.shape
		})
	});
	const panel = Admin.Panel('Test', {
		serves: { commands: [Items.create.command, Items.update.command] },
		resources: [Items],
		shape
	});
	const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	Effect.runSync(Admin.printShapeLines(panel, types));
	return {
		shapes: [Items.create, Items.update].map((form) => Admin.shapeFor(panel, Items, form, types)),
		printed: warned.mock.calls.map(([line]) => line)
	};
};

test('creating and editing one record share the larger shape', () => {
	expect(itemsWith({ count: 2 }, { count: 5 })).toEqual({
		shapes: ['panel', 'panel'],
		printed: []
	});
});

test('a ninth short input opens a page and prints one line that names the way back', () => {
	expect(itemsWith({ count: 9 }, { count: 8 })).toEqual({
		shapes: ['page', 'page'],
		printed: ['Items: 9 inputs open as a page. Set shape: "panel" to keep the side panel.']
	});
});

test.each([
	['at the form', itemsWith.bind(null, { count: 9, shape: 'panel' }, { count: 9 })],
	['for the whole panel', itemsWith.bind(null, { count: 9 }, { count: 9 }, 'panel')]
])('a panel that is set %s keeps nine inputs and prints nothing', (_, declared) => {
	expect(declared()).toEqual({ shapes: ['panel', 'panel'], printed: [] });
});

test('a page that a wide input needs prints nothing', () => {
	expect(itemsWith({ count: 9, wide: true }, { count: 1 })).toEqual({
		shapes: ['page', 'page'],
		printed: []
	});
});

test('a form with inputs in two sections, or in one with a condition, opens as a page', () => {
	const formWith = (
		fields: Schema.Struct.Fields,
		sections: SectionsInUse<typeof Item> = { Names: ['name'], Numbers: ['id'] }
	) => {
		const Items = Admin.Resource('Items', {
			schema: Item,
			right: MayEnter,
			reads,
			title: 'name',
			sections: sections as Sections<typeof Item>,
			create: Admin.Action('Add', {
				command: command('AddItem', fields),
				right: MayEnter,
				title: 'Add item'
			})
		});
		const panel = Admin.Panel('Test', {
			serves: { commands: [Items.create.command] },
			resources: [Items]
		});
		return Admin.shapeFor(panel, Items, Items.create, types);
	};
	const { name, id } = Item.fields;
	expect([formWith({ name }), formWith({ name, id })]).toEqual(['dialog', 'page']);
	const Names = { fields: ['name'], otherwise: 'Only for one.' } as const;
	for (const section of [Names, { ...Names, when: { id: ['1'] } }] as const)
		expect([formWith({ name }, { Names: section }), formWith({ id }, { Names: section })]).toEqual([
			'page',
			'dialog'
		]);
});

test('a dialog that is set for nine inputs stays and prints that they do not fit', () => {
	expect(itemsWith({ count: 9, shape: 'dialog' }, { count: 1 })).toEqual({
		shapes: ['dialog', 'dialog'],
		printed: [
			'Items: 9 inputs do not fit the dialog that is set. Leave out shape: "dialog" to open a page.'
		]
	});
});
