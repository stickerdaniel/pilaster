import { expect, test } from 'vitest';
import { byName } from './view-store.ts';

test('saved views stand in the order of their folded letters', () => {
	const views = ['Zebra', 'Österreich', 'Ärzte', 'Ostern', 'arzt'].map((name) => ({
		id: name,
		name,
		resource: 'Rooms',
		search: '',
		filters: {},
		sort: null
	}));
	expect(views.toSorted(byName).map(({ name }) => name)).toEqual([
		'arzt',
		'Ärzte',
		'Ostern',
		'Österreich',
		'Zebra'
	]);
});
