import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, Item, MayEnter, reads } from './testing/loans.ts';

const itemsWith = (
	links: ReadonlyArray<Admin.Link<typeof Item>>,
	hidden: () => boolean = () => false
) =>
	Admin.Resource('Items', {
		schema: Item,
		right: MayEnter,
		reads,
		title: 'name',
		access: { name: { hidden } },
		links
	});

const shownFor = (
	record: typeof Item.Type,
	link: Admin.Link<typeof Item>,
	hidden?: () => boolean
) => {
	const items = itemsWith([link], hidden);
	const panel = Admin.Panel('Shelf', { serves: { commands: [] }, resources: [items] });
	const screen = Admin.screenOf(panel, items, { on: 'detail', person: {}, values: record });
	return screen._tag === 'Screen' ? screen.links : undefined;
};
const drill = { id: '1', name: 'Drill' };
const named = { title: 'Site', href: ({ name }: typeof Item.Type) => name };

test.each([
	['https://shop.example/drill', 'https://shop.example/drill', 'newTab'],
	['http://shop.example/', 'http://shop.example/', 'newTab'],
	['//shop.example/drill', 'https://shop.example/drill', 'newTab'],
	['/\\shop.example/drill', 'https://shop.example/drill', 'newTab'],
	['mailto:shop@shop.example', 'mailto:shop@shop.example', 'mail'],
	['/loans?q=drill#top', '/loans?q=drill#top', 'here']
])('the address %s of a record leads to %s', (name, href, opens) => {
	expect(shownFor({ ...drill, name }, named)).toEqual([{ title: 'Site', href, opens }]);
});

test.each([
	'javascript:alert(1)',
	' JavaScript:alert(1)',
	'java\nscript:alert(1)',
	'data:text/html,<p>',
	'blob:https://shop.example/1',
	'file:///etc/hosts',
	'loans/1',
	'/.//shop.example',
	'https://',
	''
])('the address %j is refused, from a record and in a declaration', (name) => {
	expect(shownFor({ ...drill, name }, named)).toBeUndefined();
	expect(() => itemsWith([{ title: 'Site', href: name }])).toThrow(
		`The link Site of Items leads to ${name}. An address starts with https:, http:, mailto: or a slash`
	);
});

test('a link made from a hidden field is not shown, and one beside it is', () => {
	const byId = { title: 'Shelf', href: ({ id }: typeof Item.Type) => `/shelf/${id}` };
	const upper = { title: 'Site', href: ({ name }: typeof Item.Type) => `/${name.toUpperCase()}` };
	const hidden = () => true;
	expect(shownFor(drill, upper)).toEqual([{ title: 'Site', href: '/DRILL', opens: 'here' }]);
	expect(shownFor(drill, upper, hidden)).toBeUndefined();
	const read: unknown[] = [];
	const curious = {
		title: 'Site',
		href: ({ name }: typeof Item.Type) => {
			read.push(name);
			return '/site';
		}
	};
	expect(shownFor(drill, curious, hidden)).toBeUndefined();
	expect(read).toEqual([undefined]);
	expect(shownFor(drill, byId, hidden)).toEqual([
		{ title: 'Shelf', href: '/shelf/1', opens: 'here' }
	]);
});

test('two links of a resource with one name are refused', () => {
	const shelf = { title: 'Shelf', href: '/shelf' };
	expect(() => itemsWith([shelf, { ...shelf, href: '/other' }])).toThrow(
		'Two links of Items are named Shelf'
	);
});

test('a new key that no answer shows is refused', () => {
	expect(() =>
		Admin.Action('Lend', {
			command: command('LendItem', { keyHash: Schema.String }),
			right: MayEnter,
			title: 'Lend item',
			given: { keyHash: Admin.NewKey }
		})
	).toThrow('LendItem gets a new key that nobody would see. Show it with answer');
});

test('a line for the message is refused beside an answer that takes its place', () => {
	expect(() =>
		Admin.Action('Lend', {
			command: command('LendItem', {}),
			right: MayEnter,
			title: 'Lend item',
			answer: () => ({ values: { Shelf: 'A3' } }),
			tells: () => 'It lies on shelf A3.'
		})
	).toThrow('LendItem has answer and tells, and only answer would be shown. Keep one of the two');
});

test('a page to open is refused beside an answer that stays on the screen', () => {
	expect(() =>
		Admin.Action('Lend', {
			command: command('LendItem', {}),
			right: MayEnter,
			title: 'Lend item',
			answer: () => ({ values: { Shelf: 'A3' } }),
			opens: () => ({ resourceName: 'Items', id: '1' })
		})
	).toThrow(
		'LendItem has answer and opens, and the page would change before anybody has read the answer. Keep one of the two'
	);
});
