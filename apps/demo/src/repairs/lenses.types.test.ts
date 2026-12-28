import { expect, test } from 'vitest';
import { compile } from '../testing/compile.ts';

const declaring = (options: string) => `import { Records } from './records.ts';
import { RepairRecord } from './repairs/Repairs.ts';
export const Declared = Records.Lens('Declared', {
	from: RepairRecord,
	${options}
});
`;

test('the types refuse what the records of a lens do not hold', { timeout: 60_000 }, () => {
	const found = compile({
		fits: declaring(
			`where: ({ person, now }) => ({ due: { lt: new Date(now).toISOString() }, archivedBy: person.name }), list: ['title', 'archivedAt'], sort: { by: 'due' }, filters: ['cost']`
		),
		value: declaring(`where: () => ({ internal: 'yes' })`),
		field: declaring(`where: () => ({ colour: 'red' })`),
		references: declaring(`where: () => ({ partIds: { has: 'bolt' } })`),
		column: declaring(`where: () => ({}), list: ['title', 'colour']`),
		sort: declaring(`where: () => ({}), sort: { by: 'colour' }`),
		filter: declaring(`where: () => ({}), filters: ['colour']`)
	});
	const refused = [...found].filter(([, mistakes]) => mistakes.length > 0).map(([name]) => name);
	expect(found.get('fits')).toEqual([]);
	expect(refused).toEqual(['value', 'field', 'references', 'column', 'sort', 'filter']);
	expect([...found.values()].flat().map(({ line }) => line)).toEqual(refused.map(() => 5));
});
