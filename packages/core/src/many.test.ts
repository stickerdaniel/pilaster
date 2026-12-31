import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, Item, Items, MayEnter, reads } from './testing/loans.ts';

const Reserve = command('ReserveItem', {
	id: Schema.String,
	key: Schema.optionalKey(Schema.String)
});
const ReserveOnMany = Object.assign(command('ReserveItemOnMany', { id: Schema.String }), {
	servesPanel: true as const
});
const reserve = { command: Reserve, right: MayEnter, given: { id: 'id' } } as const;
const Many = Admin.Action('Reserve', {
	...reserve,
	on: Item,
	title: 'Reserve for a club',
	many: true
});
const Things = Admin.Resource('Things', {
	schema: Item,
	right: MayEnter,
	reads,
	title: 'name',
	actions: [Many]
});

test('the title of an action on many names the number and the records', () => {
	const titled = (count: number) => Admin.titleOfMany(Many, Items.noun, count);
	expect([1, 46, 1204].map(titled)).toEqual([
		'Reserve 1 item for a club',
		'Reserve 46 items for a club',
		'Reserve 1,204 items for a club'
	]);
	const Repair = Admin.Action('Repair', { ...reserve, on: Item, title: 'Repair item', many: true });
	expect(Admin.titleOfMany(Repair, Items.noun, 46)).toBe('Repair 46 items');
	const Print = Admin.Action('Print', {
		...reserve,
		on: Item,
		title: 'Print label',
		many: true,
		titleOfMany: (count) => `Print ${count} labels`
	});
	expect(Admin.titleOfMany(Print, Items.noun, 46)).toBe('Print 46 labels');
	const Count = Admin.Action('Count', {
		...reserve,
		on: Item,
		title: 'Count item',
		many: true,
		titleOfMany: (count) => `Count ${count} times`
	});
	expect(
		[Many, Repair, Print, Count].map((action) => Admin.titleOfMany(action, Items.noun, null))
	).toEqual(['Reserve items for a club', 'Repair items', 'Print label', 'Count items']);
});

test('the way out of an action on many names the records that it leaves alone', () => {
	const outOf = (dismiss: string | undefined, count: number | null) =>
		Admin.dismissOfMany(
			Admin.Action('Reserve', {
				...reserve,
				on: Item,
				title: 'Reserve',
				many: true,
				...(dismiss !== undefined && { dismiss })
			}),
			Items.noun,
			count
		);
	expect([1, 38, 1204, null].map((count) => outOf('Keep item', count))).toEqual([
		'Keep item',
		'Keep 38 items',
		'Keep 1,204 items',
		'Keep items'
	]);
	expect(outOf('Keep open', 38)).toBe('Keep open');
	expect(outOf(undefined, 38)).toBe('Cancel');
});

test('an action that needs a question of its own cannot leave the question out', () => {
	const quiet = (options: object) =>
		Admin.Action('Reserve', {
			...reserve,
			given: { id: 'id', key: Admin.NewId },
			title: 'Reserve',
			ask: false,
			...options
		} as never);
	expect(quiet({}).ask).toBe(false);
	expect(quiet({ ask: undefined }).ask).toBe(true);
	const mistakes = [
		[{ given: { id: 'id' } }, 'key'],
		[{ danger: true }, 'danger'],
		[{ text: () => 'Sure?' }, 'text'],
		[{ answer: () => ({ values: {} }) }, 'answer']
	] as const;
	for (const [options, name] of mistakes)
		expect(() => quiet(options)).toThrow(`Reserve has ask: false, and ${name} needs a question`);
});

test('an action that cannot run on many records is refused where it is declared', () => {
	expect(() => Admin.Action('Reserve', { ...reserve, given: {}, title: '', many: true })).toThrow(
		'Reserve runs on many records, so name the schema of these records with on'
	);
	expect(() =>
		Admin.Action('Reserve', {
			...reserve,
			on: Item,
			title: '',
			many: true,
			given: { id: 'id', key: Admin.NewKey },
			answer: () => ({ values: {} })
		})
	).toThrow('Reserve runs on many records, and nobody would see the key or file of each');
	expect(() =>
		Admin.Action('Reserve', {
			...reserve,
			on: Item,
			title: '',
			many: true,
			downloads: () => ({ href: '/label.pdf', name: 'label.pdf' })
		})
	).toThrow('Reserve runs on many records, and nobody would see the key or file of each');
	expect(() =>
		Admin.Action('Reserve', {
			...reserve,
			on: Item,
			title: '',
			many: true,
			opens: () => ({ resourceName: 'Items', id: '1' })
		})
	).toThrow(
		'Reserve runs on many records, and a person can stand on one page alone. Leave opens out'
	);
	expect(() =>
		Admin.Action('Reserve', { ...reserve, on: Item, title: '', titleOfMany: () => '' })
	).toThrow('Reserve has titleOfMany and runs on one record');
});

test('a panel starts with an action on many once the Api serves the command that starts it', () => {
	const panel = (...commands: readonly Admin.Command[]) =>
		Admin.Panel('Things', { serves: { commands }, resources: [Things] as never });
	expect(() => panel(Reserve)).toThrow(
		'Reserve runs on many records, and the Api does not serve ReserveItemOnMany'
	);
	expect(() => panel(Reserve, command('ReserveItemOnMany', {}))).toThrow(
		'Reserve runs on many records'
	);
	expect(
		Admin.Panel('Things', {
			serves: { commands: [Reserve, ReserveOnMany] },
			resources: [Things]
		}).resources
	).toEqual([Things]);
});
