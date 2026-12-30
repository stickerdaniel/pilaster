import { expect, test } from 'vitest';
import { compile } from '../testing/compile.ts';

const declaring = (options: string) => `import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { MayChangeRooms, MayListBookings, MayOpenRooms } from './acting.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Room } from './room.ts';
import { Request, RequestCount, RequestLastPage, RequestPage } from './rooms/requests.ts';
class Bare extends Domain.Query('Bare', { middleware: [MayOpenRooms, MayListBookings], input: {}, success: Schema.Int }) {}
class Wanting extends Domain.Query('Wanting', { middleware: [MayListBookings], input: { day: Schema.String }, success: Schema.Int }) {}
class Text extends Domain.Query('Text', { middleware: [MayListBookings], input: {}, success: Schema.String }) {}
const reads = { list: RequestPage, total: RequestCount, lastPage: RequestLastPage };
const usual = { schema: Request, reads, right: MayListBookings, record: { of: Room, by: 'roomId' }, list: ['start'], sort: { by: 'start' } } as const;
export const Declared = Admin.Lens('Declared', { ...usual, ${options} });
export const all = [MayChangeRooms, Repairs, Bare, Wanting, Text];
`;

test('the types refuse a lens whose queries do not fit it', { timeout: 60_000 }, () => {
	const found = compile({
		fits: declaring(`search: true, filters: ['start', 'personId']`),
		right: declaring(`right: MayChangeRooms`),
		filter: declaring(`filters: ['roomId']`),
		group: declaring(`filters: ['start'], filterGroups: { Both: ['personId'] }`),
		sort: declaring(`sort: { by: 'personId' }`),
		search: declaring(`reads: { ...reads, total: Bare }, search: true`),
		needs: declaring(`reads: { ...reads, total: Wanting }`),
		answer: declaring(`reads: { ...reads, total: Text }`),
		record: declaring(`record: { of: Room, by: 'personId' }`),
		column: declaring(`list: ['colour']`)
	});
	const told = (name: string) => (found.get(name) ?? []).map(({ message }) => message).join('\n');
	expect(found.get('fits')).toEqual([]);
	expect(told('right')).toContain('RequestPage does not carry the right Demo/MayChangeRooms');
	expect(told('filter')).toContain('RequestPage does not take the filter roomId');
	expect(told('group')).toContain('"personId"');
	expect(told('sort')).toContain('RequestPage does not take the sort personId');
	expect(told('search')).toContain('Bare does not take search');
	expect(told('needs')).toContain(
		'Wanting needs day, and a lens sends search, filters, sort, take and after'
	);
	expect(told('answer')).toContain('Text does not answer a number');
	expect(told('record')).toContain('"personId"');
	expect(told('column')).toContain('"colour"');
});

test(
	'the types ask for the source of a lens, and for a lens over the record of its resource',
	{
		timeout: 60_000
	},
	() => {
		const head = `import * as Layer from 'effect/Layer';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { holds, MayOpenRooms } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { Records } from './records.ts';
import { RepairRecord } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';
import type { SourceOf } from '#repo/core/internal';
`;
		const views = (
			sources: string
		) => `${head}declare const DemoAdmin: Admin.PanelClass<'One', readonly [typeof Rooms]>;
declare const rooms: Layer.Layer<SourceOf<'Rooms'>>;
declare const requests: Layer.Layer<SourceOf<'Requests'>>;
export const views = pagesOf(DemoAdmin, { title: '', fieldTypes, sources: ${sources}, person: personWith, holds, account: ({ name }) => ({ name, detail: '' }) });
export const all = [MayOpenRooms, Records, RepairRecord, requests, rooms];
`;
		const found = compile({
			both: views('Layer.merge(rooms, requests)'),
			one: views('rooms'),
			stranger: `${head}export class Others extends Records.Resource('Others', { from: RepairRecord, right: MayOpenRooms, title: 'title', lenses: Rooms.lenses }) {}
export const all = [Admin, Layer, fieldTypes, pagesOf, holds, personWith];
export type Known = SourceOf<'Rooms'>;
`
		});
		expect(found.get('both')).toEqual([]);
		expect(
			found
				.get('one')
				?.map(({ message }) => message)
				.join()
		).toContain('"Requests"');
		expect(found.get('stranger')).not.toEqual([]);
	}
);

test(
	'the types ask for the query of a lens in a run on many, and for one that needs the person alone',
	{ timeout: 60_000 },
	() => {
		const served = (layer: string) => `import * as Layer from 'effect/Layer';
import { resources } from './api.ts';
import { RequestsLive } from './rooms/requests-live.ts';
type Rest = Exclude<Layer.Services<typeof resources.layer>, Layer.Success<typeof RequestsLive>>;
export const layer: Layer.Layer<Layer.Success<typeof resources.layer>, unknown, Rest | Layer.Services<typeof RequestsLive>> = ${layer};
export const all = [Layer, RequestsLive];
`;
		const declared = (
			middleware: string,
			onMany = ''
		) => `import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Admin from '#repo/core';
import { MayOpenRooms } from './acting.ts';
import { Records } from './records.ts';
class Tenant extends Domain.RequestContext<Tenant>()('Demo/Tenant', Schema.Struct({ id: Schema.String })) {}
export class InTenant extends RpcMiddleware.Service<InTenant, { provides: Tenant }>()('Demo/InTenant') {}
class PlaceRecord extends Records.Aggregate('Place', { schema: Schema.Struct({ id: Schema.String, name: Schema.String }), right: MayOpenRooms }) {}
const Visit = Schema.Struct({ id: Schema.String, placeId: Schema.String.pipe(Admin.refersTo(() => PlaceRecord.schema)), day: Schema.String });
const listing = { sort: Schema.Struct({ by: Schema.Literal('day'), descending: Schema.Boolean }), take: Admin.PageSize };
const Cursor = Schema.NullOr(Schema.String);
class VisitPage extends Domain.Query('VisitPage', { middleware: ${middleware}, input: { ...listing, after: Admin.After }, success: Admin.LensPage(Visit) }) {}
class VisitCount extends Domain.Query('VisitCount', { middleware: [MayOpenRooms], input: {}, success: Schema.Int }) {}
class VisitLastPage extends Domain.Query('VisitLastPage', { middleware: [MayOpenRooms], input: listing, success: Cursor }) {}
class Visits extends Admin.Lens('Visits', { schema: Visit, reads: { list: VisitPage, total: VisitCount, lastPage: VisitLastPage }, record: { of: PlaceRecord.schema, by: 'placeId' }, list: ['day'], sort: { by: 'day' } }) {}
export class Places extends Records.Resource('Places', { from: PlaceRecord, right: MayOpenRooms, title: 'name', lenses: [Visits], ${onMany} }) {}
`;
		const tenant = '[MayOpenRooms, InTenant]';
		const found = compile({
			given: served('resources.layer.pipe(Layer.provide(RequestsLive))'),
			bare: served('resources.layer'),
			person: declared('[MayOpenRooms]', `onMany: ['Archive']`),
			tenant: declared(tenant, `onMany: ['Archive']`),
			alone: declared(tenant)
		});
		const told = (name: string) => found.get(name)?.map(({ message }) => message);
		expect(
			['given', 'person', 'alone'].flatMap((name) => told(name)?.map((each) => [name, each]))
		).toEqual([]);
		expect(told('bare')?.join()).toContain('RequestPage');
		expect(told('tenant')?.join()).toContain(
			'VisitPage fills a lens whose rows a run reads, and a run knows the person alone. Its middleware also provides Demo/Tenant: use one that provides the person alone'
		);
	}
);
