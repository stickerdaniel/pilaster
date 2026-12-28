import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { bindFields, fieldTypes } from './internal.ts';

class MayRead extends RpcMiddleware.Service<MayRead>()('Test/MayRead') {}
const read = { kind: 'Query', queryName: 'Read', middleware: [MayRead] } as const;

const Stop = Schema.Struct({
	id: Schema.String,
	country: Admin.Country(),
	fare: Admin.Money('EUR')
});
const Trips: Admin.AnyResource = Admin.Resource('Trips', {
	schema: Schema.Struct({ id: Schema.String, stops: Admin.Parts(Stop, { title: 'country' }) }),
	right: MayRead,
	reads: { list: read, total: read, lastPage: read, record: read },
	title: 'id'
});
const bound = bindFields(
	Admin.Panel('Test', { serves: { commands: [] }, resources: [Trips] }) as Admin.AnyPanel,
	fieldTypes
);

test('a country and an amount that only a part has read as in a field of the record', async () => {
	await bound.load(Trips);
	const [country, fare] = bound.field(Trips, 'stops').columns;
	expect(country?.text({ value: 'DE' })).toBe('Germany');
	expect(fare?.text({ value: 12.5 })).toBe('€12.50');
});
