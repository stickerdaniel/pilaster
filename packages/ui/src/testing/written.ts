import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { bindFields, fieldTypes, type FieldTypes } from '#repo/fields/internal';
import { linesIn, textIn } from '../import/read.ts';
import { writerOf, type WriterOptions } from '../pages/export.ts';

class MayRead extends RpcMiddleware.Service<MayRead>()('Written/MayRead') {}
const read = { kind: 'Query', queryName: 'Read', middleware: [MayRead] } as const;

export const boundIn = async (fields: Schema.Struct.Fields, types: FieldTypes = fieldTypes) => {
	const Goods: Admin.AnyResource = Admin.Resource('Goods', {
		schema: Schema.Struct({ id: Schema.String, ...fields }),
		right: MayRead,
		reads: { list: read, total: read, lastPage: read, record: read },
		title: 'id',
		list: Object.keys(fields),
		detail: []
	} as never);
	const panel: Admin.AnyPanel = Admin.Panel('Goods', {
		serves: { commands: [] },
		resources: [Goods]
	} as never);
	const { field, load } = bindFields(panel, types);
	await load(Goods);
	return (id: string) => field(Goods, id);
};

export const fileOf = (
	columns: Parameters<typeof writerOf>[0],
	rows: ReadonlyArray<{
		readonly record: Admin.ExportRow['record'];
		readonly labels?: Admin.ExportRow['labels'];
		readonly place?: Admin.PlaceValue;
	}>,
	options: Partial<WriterOptions> = {}
) => {
	const writer = writerOf(columns, { descending: false, hasComma: false, ...options });
	writer.add(rows.map((row) => ({ labels: {}, place: null, ...row })));
	return writer.file().join('');
};

export const cellsOf = (file: string, sign = ',') =>
	linesIn(textIn(new TextEncoder().encode(file)).text, sign).lines.map(({ cells }) => cells);
