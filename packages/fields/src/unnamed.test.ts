import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { bindFields, fieldTypes } from './internal.ts';

class MayRead extends RpcMiddleware.Service<MayRead>()('Test/MayRead') {}
const read = { kind: 'Query', queryName: 'Read', middleware: [MayRead] } as const;

const Trips: Admin.AnyResource = Admin.Resource('Trips', {
	schema: Schema.Struct({ id: Schema.String, price: Admin.Money('EUR') }),
	right: MayRead,
	reads: { list: read, total: read, lastPage: read, record: read },
	title: 'id',
	list: ['id'],
	detail: ['id']
});

test('a field that no list and no page names has its look once the resource has loaded', async () => {
	const bound = bindFields(
		Admin.Panel('Test', { serves: { commands: [] }, resources: [Trips] }) as Admin.AnyPanel,
		fieldTypes
	);
	await bound.load(Trips);
	const given = { value: 1234.5, label: '', now: 0 };
	expect(bound.field(Trips, 'price').text(given)).toBe('€1,234.50');
});
