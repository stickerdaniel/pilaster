import * as Schema from 'effect/Schema';
import { expect, test, vi } from 'vitest';
import { boundIn } from '../testing/written.ts';
import { isUntouched } from './untouched.ts';

vi.stubEnv('TZ', 'Europe/Berlin');

const field = await boundIn({
	sku: Schema.String,
	soldAt: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	opensAt: Schema.String.annotate({ admin: { kind: 'time' } })
});
const stays = (id: string, value: unknown, cell: string) =>
	isUntouched(field(id), cell, { value, label: undefined });

test('a time keeps its seconds while its cell says the minute that the export wrote', () => {
	const soldAt = Date.UTC(2026, 9, 25, 1, 30, 12, 345);
	expect(stays('soldAt', soldAt, '2026-10-25 02:30')).toBe(true);
	expect(stays('soldAt', soldAt, '2026-10-25 02:30:00')).toBe(true);
	expect(stays('soldAt', soldAt, '2026-10-25 02:30:12')).toBe(false);
	expect(stays('soldAt', soldAt, '2026-10-25 02:31:00')).toBe(false);
	expect(stays('opensAt', '14:02', '14:02:00')).toBe(true);
});

test('a text that ends like a time is compared as it is', () => {
	expect(stays('sku', '10:30', '10:30:00')).toBe(false);
	expect(stays('sku', '=1+1', "'=1+1")).toBe(true);
	expect(stays('sku', '0012', '12')).toBe(false);
});
