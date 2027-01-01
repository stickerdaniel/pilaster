import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import {
	RecordArchived,
	RecordMissing,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from './index.ts';
import { MayPlan, Named, opens, Records, SignedIn } from './testing/asking.ts';
import { MakerRecord } from './testing/events.ts';

const Size = Admin.Choice({ small: 'Small', large: 'Large' });
const makerId = Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema));
const hidden = { hidden: () => true };

const lasting = (unit: 'minutes' | 'hours') =>
	Schema.Int.annotate({ admin: { kind: 'duration', unit } });

const Model = Schema.Struct({
	...Named,
	size: Size,
	weight: Schema.NullOr(Schema.Int),
	deposit: Admin.Money('USD'),
	longest: lasting('minutes'),
	insured: Schema.Boolean,
	cost: Schema.Int,
	pin: Admin.Secret(Schema.String),
	makerId,
	makerIds: Schema.Array(makerId),
	manual: Schema.NullOr(Admin.Attachment({ accept: ['image/png'], most: '1 MB' })),
	parts: Admin.Parts(Schema.Struct({ ...Named, price: Schema.Int }), { title: 'name' })
});
class ModelRecord extends Records.Aggregate('Model', {
	schema: Model,
	right: MayPlan,
	access: { cost: hidden }
}) {}
class Models extends Records.Resource('Models', {
	from: ModelRecord,
	right: opens,
	title: 'name'
}) {}
const modelId = Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => ModelRecord.schema));

const Booking = Schema.Struct({
	...Named,
	modelId,
	spareId: Schema.NullOr(modelId),
	modelIds: Schema.Array(modelId),
	size: Schema.NullOr(Size),
	color: Schema.NullOr(Admin.Choice({ red: 'Red', small: 'Small' })),
	weight: Schema.Int,
	load: Schema.NullOr(Schema.Int),
	deposit: Schema.NullOr(Admin.Money('EUR')),
	longest: Schema.NullOr(lasting('hours')),
	remark: Schema.NullOr(Schema.String),
	pin: Schema.NullOr(Admin.Secret(Schema.String)),
	isPaid: Schema.Boolean,
	makerId: Schema.NullOr(makerId),
	manual: Schema.NullOr(Admin.Attachment({ accept: ['image/png'], most: '1 MB' })),
	parts: Admin.Parts(Schema.Struct({ ...Named, price: Schema.Int }), { title: 'name' })
});
const declare = (derives: object, options: object = {}) =>
	Records.Aggregate('Booking', {
		schema: Booking,
		right: MayPlan,
		derives: derives as never,
		...options
	});
const start = (derives: object) =>
	Records.Resource('Bookings', { from: declare(derives), right: opens, title: 'name' }).reads.list
		.definition.waitsFor;

test.each([
	['the key', { id: 'modelId.name' }, 'has id, the key of the record. Take another field'],
	[
		'a field of a part',
		{ 'parts.price': 'modelId.load' },
		'has parts.price, a field of a part. Take a field of the record itself'
	],
	[
		'a field that the record lacks',
		{ width: 'modelId.weight' },
		'has width, which is no field of the record. Take a field of the record itself'
	],
	[
		'a path from a field that the record lacks',
		{ size: 'model.size' },
		'has size from model.size, and model refers to no single record'
	],
	[
		'a path from a value',
		{ size: 'remark.size' },
		'has size from remark.size, and remark refers to no single record'
	],
	[
		'a path from a list of references',
		{ size: 'modelIds.size' },
		'has size from modelIds.size, and modelIds refers to no single record'
	],
	[
		'a path without a field',
		{ size: 'modelId' },
		'has size from modelId. Take one field of the record behind modelId'
	],
	[
		'a path over two records',
		{ remark: 'modelId.makerId.name' },
		'has remark from modelId.makerId.name. Take one field of the record behind modelId'
	],
	[
		'a field without an empty value behind a reference that can be empty',
		{ weight: 'spareId.weight' },
		'has weight, and spareId can be empty. Make weight Schema.NullOr(...), so that it can be empty too'
	],
	[
		'a plain yes or no behind a reference that can be empty',
		{ isPaid: 'spareId.insured' },
		'has isPaid, and spareId can be empty. Make isPaid Schema.NullOr(...), so that it can be empty too'
	],
	[
		'a secret as the copy of a text',
		{ pin: 'modelId.name' },
		'has pin, a secret. A copied value would lie in pin without encryption. Take another field'
	],
	[
		'a secret as the copy of a secret',
		{ pin: 'modelId.pin' },
		'has pin, a secret. A copied value would lie in pin without encryption. Take another field'
	]
])('the start refuses %s in derives', (_, derives, reason) => {
	expect(() => declare(derives)).toThrow(`derives of Booking ${reason}`);
});

test('the start refuses a copy that when can empty', () => {
	const when = { load: { while: { isPaid: [true] } } };
	expect(() => declare({ load: 'modelId.weight' }, { when })).toThrow(
		'Booking has load in derives and in when.'
	);
});

test('the start refuses the rule readOnly on a copy', () => {
	const access = { load: { readOnly: () => true } };
	expect(() => declare({ load: 'modelId.weight' }, { access })).toThrow(
		'access of Booking has readOnly for load, and nobody can send load. Take readOnly out'
	);
});

test('the start asks for the rule hidden on a copy whose reference can be hidden', () => {
	const load = { load: 'modelId.weight' };
	expect(() => declare(load, { access: { modelId: hidden } })).toThrow(
		'derives of Booking has load, which depends on modelId, and access can hide modelId. Give load the rule hidden too, because its presence tells modelId'
	);
	expect(() => declare(load, { access: { modelId: hidden, load: hidden } })).not.toThrow();
});

test('the start asks a command of its own for the rejection RecordUnfit', () => {
	class BookingMoved extends Domain.Event('BookingMoved', snapshotOf(Booking)) {}
	const moving =
		(...more: readonly unknown[]) =>
		() =>
			declare(
				{ load: 'modelId.weight' },
				{
					commands: [
						Domain.Command('MoveBooking', {
							middleware: [SignedIn, MayPlan],
							input: { id: Schema.String, modelId },
							events: [BookingMoved],
							rejects: [RecordMissing, RecordArchived, ReferenceRefused, ...more] as never
						})
					],
					decide: { MoveBooking: () => Effect.succeed({}) }
				}
			);
	expect(moving()).toThrow('MoveBooking');
	expect(moving()).toThrow('RecordUnfit');
	expect(moving(RecordUnfit)).not.toThrow();
});

test('the start names a circle through a copy and its reference', () => {
	const when = {
		remark: { while: { size: ['small'] } },
		spareId: { while: { color: ['red'] } }
	};
	const derives = { size: 'spareId.size', color: 'spareId.color' };
	expect(() => declare(derives, { when })).toThrow(
		'Booking runs in a circle: spareId follows color in when, and color follows spareId in derives. Take one of them out'
	);
});

test('the start refuses an end of a link in derives', () => {
	const schema = Schema.Struct({ modelId, otherId: modelId });
	expect(() =>
		Records.Link('Match', {
			schema,
			between: ['modelId', 'otherId'],
			right: MayPlan,
			derives: { otherId: 'modelId.name' } as never
		})
	).toThrow(
		'derives of Match has otherId, an end of the link. Take another field of the record itself'
	);
});

test('a link whose only value is a copy serves no command that changes it', () => {
	const fields = { modelId, makerId, load: Schema.NullOr(Schema.Int) };
	const commandsOf = (more: Schema.Struct.Fields) =>
		Records.Link('Fare', {
			schema: Schema.Struct({ ...fields, ...more }),
			between: ['modelId', 'makerId'],
			right: MayPlan,
			derives: { load: 'modelId.weight' } as never
		}).decisions.map(({ command }) => command.tag);
	expect(commandsOf({})).toEqual(['AddFare', 'RemoveFare']);
	expect(commandsOf({ note: Schema.String })).toEqual(['AddFare', 'UpdateFare', 'RemoveFare']);
});

const uncopied = 'and a reference, a file or a list of parts cannot be copied. Take a value';

test.each([
	['a field that the other record lacks', 'load', 'motor', ', and Model has no field motor'],
	['a reference', 'makerId', 'makerId', `, ${uncopied}`],
	['a list of references', 'remark', 'makerIds', `, ${uncopied}`],
	['a file', 'manual', 'manual', `, ${uncopied}`],
	['a list of parts', 'parts', 'parts', `, ${uncopied}`],
	[
		'a secret',
		'remark',
		'pin',
		', and pin of Model is a secret. A copy would show it outside its record. Take another field'
	],
	['a value for a reference', 'makerId', 'name', `, ${uncopied}`],
	[
		'another kind',
		'size',
		'name',
		'. name of Model is a text, and size of Booking is a choice. Take a field of the same kind'
	],
	[
		'another currency',
		'deposit',
		'deposit',
		'. deposit of Model is in USD, and deposit of Booking is in EUR. Give both the same currency'
	],
	[
		'another unit',
		'longest',
		'longest',
		'. longest of Model is in minutes, and longest of Booking is in hours. Give both the same unit'
	],
	[
		'a field that can be empty for one that cannot',
		'weight',
		'weight',
		'. weight of Model can be empty, and weight of Booking cannot. Make weight of Booking Schema.NullOr(...)'
	],
	[
		'a choice with another value',
		'color',
		'size',
		'. size of Model can be large, and color of Booking has no such value. Give both the same choice'
	],
	[
		'a hidden field',
		'load',
		'cost',
		', and modelId.cost has the rule hidden. The copy would tell its value, so leave one of the two out'
	]
])('the first read refuses %s from the other record', (_, field, other, reason) => {
	expect(() => start({ [field]: `modelId.${other}` })).toThrow(
		`derives of Booking has ${field} from modelId.${other}${reason}`
	);
});

test('the first read takes the same choice, and a number from either reference', () => {
	expect(Models.resourceName).toBe('Models');
	expect(() => start({ size: 'modelId.size', load: 'spareId.weight' })).not.toThrow();
});
