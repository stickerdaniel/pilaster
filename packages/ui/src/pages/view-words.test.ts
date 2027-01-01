import { expect, test } from 'vitest';
import type { Kit } from './kit.ts';
import { orderNamed } from './view-words.ts';

const kitOf = (ordered: object | undefined) =>
	({ whole: { ordered }, field: () => ({ title: 'Shelf place' }) }) as unknown as Kit;
const upwards = { by: 'listPlace', descending: false };

test('a view names the own order only for a list that people order', () => {
	expect(orderNamed(kitOf({ within: null }), upwards).alone).toBe('Own order');
	expect(orderNamed(kitOf(undefined), upwards).alone).toBe('Shelf place, ascending');
});
