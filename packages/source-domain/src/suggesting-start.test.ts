import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordMissing, snapshotOf } from './index.ts';
import { guards, MayPlan, Named, opens, Records } from './testing/asking.ts';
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
	drive: Schema.NullOr(Schema.String),
	makerId: Schema.NullOr(makerId),
	manual: Schema.NullOr(Admin.Attachment({ accept: ['image/png'], most: '1 MB' })),
	parts: Admin.Parts(Schema.Struct({ ...Named, price: Schema.Int }), { title: 'name' })
});
class BookingRecord extends Records.Aggregate('Booking', {
	schema: Booking,
	right: MayPlan,
	derives: { drive: 'modelId.name' } as never
}) {}
const declare = (suggests: object, options: object = {}) =>
	Records.Resource('Bookings', {
		from: BookingRecord,
		right: opens,
		title: 'name',
		suggests: suggests as never,
		...options
	});
const start = (suggests: object) => declare(suggests).reads.list.definition.waitsFor;

const answers = () => undefined;

test.each([
	['the key', { id: answers }, 'suggests id, the key of the record. Take another field'],
	[
		'a field of a part',
		{ 'parts.price': answers },
		'suggests parts.price, a field of a part. Take a field of the record itself'
	],
	[
		'a field that the record lacks',
		{ width: 'modelId.weight' },
		'suggests width, which is no field of the record. Take a field of the record itself'
	],
	[
		'a field that no form asks for',
		{ createdAt: answers },
		'suggests createdAt, and no form asks for createdAt. Take it out of suggests'
	],
	[
		'a field that the server copies',
		{ drive: answers },
		'suggests drive, and the server copies drive from modelId. Take it out of suggests'
	],
	[
		'a secret from a path',
		{ pin: 'modelId.pin' },
		'suggests pin, a secret. A form would show a suggested value. Take another field'
	],
	[
		'a secret from a function',
		{ pin: answers },
		'suggests pin, a secret. A form would show a suggested value. Take another field'
	],
	[
		'a plain yes or no',
		{ isPaid: 'modelId.insured' },
		'suggests isPaid, and a yes or no is never empty, so no suggestion could fill it in. Make isPaid Schema.NullOr(Schema.Boolean)'
	]
])('the start refuses %s in suggests', (_, suggests, reason) => {
	expect(() => declare(suggests)).toThrow(`Bookings ${reason}`);
});

test.each([
	[
		'from a field that the record lacks',
		'size',
		'model.size',
		', and model refers to no single record'
	],
	['from a value', 'size', 'remark.size', ', and remark refers to no single record'],
	[
		'from a list of references',
		'size',
		'modelIds.size',
		', and modelIds refers to no single record'
	],
	['without a field', 'size', 'modelId', '. Take one field of the record behind modelId'],
	[
		'over two records',
		'remark',
		'modelId.makerId.name',
		'. Take one field of the record behind modelId'
	]
])('the start refuses a path %s in suggests', (_, field, path, reason) => {
	expect(() => declare({ [field]: path })).toThrow(
		`suggests of Bookings has ${field} from ${path}${reason}`
	);
});

test('the start refuses a reference in suggests', () => {
	expect(() => declare({ makerId: answers })).toThrow(
		'The input makerId of Create is chosen from other records, so the action cannot suggest a value for it'
	);
});

const Bill = Schema.Struct({
	...Named,
	modelId,
	fee: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
	size: Size.pipe(Schema.withDecodingDefaultKey(Effect.succeed('small' as const))),
	isLate: Schema.NullOr(Schema.Boolean).pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
	label: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	hint: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	bonus: Schema.NullOr(Schema.Int).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	day: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => Date.now()))),
	locked: Schema.NullOr(Schema.Int),
	parts: Booking.fields.parts
});
class BillRecord extends Records.Aggregate('Bill', {
	schema: Bill,
	right: MayPlan,
	access: { locked: { readOnly: () => true } }
}) {}
const billing = (suggests: object) => () =>
	Records.Resource('Bills', {
		from: BillRecord,
		right: opens,
		title: 'name',
		suggests: suggests as never
	});

test.each([
	['fee', 'modelId.weight'],
	['size', answers],
	['isLate', answers]
])('the start refuses a suggestion for %s, which has a default', (field, suggest) => {
	expect(billing({ [field]: suggest })).toThrow(
		`Bills suggests ${field}, and a field with a default is never empty, so no suggestion could fill it in. Take the default out`
	);
});

test.each(['label', 'hint', 'bonus', 'day', 'locked', 'parts'])(
	'the start takes a suggestion for %s, which can start empty',
	(field) => {
		expect(billing({ [field]: answers })).not.toThrow();
	}
);

class BookingMade extends Domain.Event('BookingMade', snapshotOf(Booking)) {}
class MakeBooking extends Domain.Command('MakeBooking', {
	middleware: guards,
	input: { id: Schema.String },
	events: [BookingMade],
	rejects: [RecordMissing]
}) {}
const own = (name: string, on?: Admin.RecordSchema) =>
	Admin.Action(name, { command: MakeBooking, right: MayPlan, title: name, on } as never);

test('the start refuses suggests beside two forms of its own, and takes it beside one', () => {
	const create = own('Make');
	const update = own('Change', BookingRecord.schema);
	expect(() => declare({ load: answers }, { create, update })).toThrow(
		'Bookings has suggests, and its forms are actions of your own. Give suggests to these actions'
	);
	expect(() => declare({ load: answers }, { create })).not.toThrow();
});

test('the start refuses a path over an end of a link, and a suggestion for an end', () => {
	const Fare = Schema.Struct({
		modelId,
		makerId,
		spareId: modelId,
		load: Schema.NullOr(Schema.Int)
	});
	class FareRecord extends Records.Link('Fare', {
		schema: Fare,
		between: ['modelId', 'makerId'],
		right: MayPlan
	}) {}
	const suggesting = (suggests: object) => () =>
		Records.Resource('Fares', { from: FareRecord, right: opens, suggests: suggests as never });
	expect(suggesting({ load: 'modelId.weight' })).toThrow(
		'Fares suggests load from modelId.weight, and one "Add" takes several records there. Use derives'
	);
	expect(suggesting({ makerId: answers })).toThrow(
		'Fares suggests makerId, an end of the link. Take another field of the record itself'
	);
	expect(suggesting({ load: 'spareId.weight' })).not.toThrow();
});

test('a function on a link finds no value for its two ends', () => {
	const Trip = Schema.Struct({
		modelId,
		makerId,
		note: Schema.String,
		load: Schema.NullOr(Schema.Int)
	});
	class TripRecord extends Records.Link('Trip', {
		schema: Trip,
		between: ['modelId', 'makerId'],
		right: MayPlan
	}) {}
	const { create, update } = Records.Resource('Trips', {
		from: TripRecord,
		right: opens,
		suggests: { note: (typed) => Object.keys(typed).join() }
	});
	const typed = { modelId: 'bike', makerId: 'ada', load: 3 };
	for (const action of [create, update])
		expect(Admin.suggestedFor(action, 'note', typed, {} as never)).toBe('load');
});

const uncopied = 'and a reference, a file or a list of parts cannot be copied. Take a value';

test.each([
	['a field that the other record lacks', 'load', 'motor', ', and Model has no field motor'],
	['a reference', 'remark', 'makerId', `, ${uncopied}`],
	['a list of references', 'remark', 'makerIds', `, ${uncopied}`],
	['a file', 'manual', 'manual', `, ${uncopied}`],
	['a list of parts', 'parts', 'parts', `, ${uncopied}`],
	[
		'a secret',
		'remark',
		'pin',
		', and pin of Model is a secret. A copy would show it outside its record. Take another field'
	],
	[
		'another kind',
		'size',
		'name',
		'. name of Model is a text, and size of Bookings is a choice. Take a field of the same kind'
	],
	[
		'another currency',
		'deposit',
		'deposit',
		'. deposit of Model is in USD, and deposit of Bookings is in EUR. Give both the same currency'
	],
	[
		'another unit',
		'longest',
		'longest',
		'. longest of Model is in minutes, and longest of Bookings is in hours. Give both the same unit'
	],
	[
		'a field that can be empty for one that cannot',
		'weight',
		'weight',
		'. weight of Model can be empty, and weight of Bookings cannot. Make weight of Bookings Schema.NullOr(...)'
	],
	[
		'a choice with another value',
		'color',
		'size',
		'. size of Model can be large, and color of Bookings has no such value. Give both the same choice'
	],
	[
		'a hidden field',
		'load',
		'cost',
		', and modelId.cost has the rule hidden. The copy would tell its value, so leave one of the two out'
	]
])('the first read refuses %s from the other record', (_, field, other, reason) => {
	expect(() => start({ [field]: `modelId.${other}` })).toThrow(
		`suggests of Bookings has ${field} from modelId.${other}${reason}`
	);
});

test('the first read takes the same choice, a number from either reference and a function', () => {
	expect(Models.resourceName).toBe('Models');
	expect(() =>
		start({ size: 'modelId.size', load: 'spareId.weight', remark: answers })
	).not.toThrow();
});
