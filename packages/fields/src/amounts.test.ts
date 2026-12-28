import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core/internal';
import { amountsOf } from './amounts.ts';
import { bindFields, fieldTypes } from './internal.ts';

class MayRead extends RpcMiddleware.Service<MayRead>()('Test/MayRead') {}
const read = { kind: 'Query', queryName: 'Read', middleware: [MayRead] } as const;

const Trip = Schema.Struct({
	id: Schema.String,
	price: Admin.Money('EUR'),
	pieces: Schema.Int,
	lasted: Schema.Int.annotate({ admin: { kind: 'duration', unit: 'minutes' } })
});
const Trips: Admin.AnyResource = Admin.Resource('Trips', {
	schema: Trip,
	right: MayRead,
	reads: { list: read, total: read, lastPage: read, record: read },
	title: 'id'
});
const bound = bindFields(
	Admin.Panel('Test', { serves: { commands: [] }, resources: [Trips] }) as Admin.AnyPanel,
	fieldTypes
);
const amounts = (field: keyof typeof Trip.Type) => amountsOf(bound.field(Trips, field));

beforeAll(() => bound.load(Trips));
afterEach(() => vi.unstubAllGlobals());

test('money has its sign and its cents in the language of the page, also in short', () => {
	expect(amounts('price').text(1234.5)).toBe('€1,234.50');
	expect(amounts('price').text(56_780_000)).toBe('€56.8M');
	expect(amounts('price').full(56_780_000)).toBe('€56,780,000.00');
	vi.stubGlobal('document', { documentElement: { lang: 'de' } });
	expect(amounts('price').text(1234.5)).toBe('1.234,50\u00a0€');
	expect(amounts('price').text(56_780_000)).toBe('56,8\u00a0Mio.\u00a0€');
});

test('an average of whole numbers has two decimals at most, and a count has its thousands', () => {
	expect(amounts('pieces').text(1234.5678)).toBe('1,234.57');
	expect(amounts('pieces').text(12)).toBe('12');
	expect(amountsOf().text(1234)).toBe('1,234');
	expect(amountsOf().tick(1200)).toBe('1.2K');
});

test('a length of time stays one, however long it is', () => {
	expect(amounts('lasted').text(90.4)).toBe(amounts('lasted').full(90));
	expect(amounts('lasted').isLarge(20_000_000)).toBe(false);
	expect(amounts('lasted').tick(90)).toBe(amounts('lasted').full(90));
});
