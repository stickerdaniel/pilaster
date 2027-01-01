import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core';
import {
	FieldClosed,
	RecordMissing,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '#repo/source-domain';
import { ActingPerson, MayChangeRooms, MayOpenRooms } from './acting.ts';
import { ChangeRoom, Room, RoomChanged, RoomRecord, RoomRules } from './room.ts';
import { Records } from './records.ts';
import { compile, offered } from './testing/compile.ts';

const nested = (field: string) =>
	`The field ${field} holds more than Records.Aggregate can keep. It takes texts, numbers, booleans, choices, files, secrets, references and lists of texts or references, each also as NullOr. Declare an aggregate with other fields by hand`;
const kept = (field: string) =>
	`The aggregate keeps the field ${field} itself, so leave it out of the schema or give yours another name`;

const reserved = (field: string) =>
	`The name ${field} already has a meaning in events, filters or JavaScript, so give the field another name`;
const atTheStart = (name: string, message: string) =>
	message
		.replace(/^The aggregate keeps/, `${name} keeps`)
		.replace(/(?<=^The name .*, so give the field)(?= another name$)/, ` of ${name}`);
const changing = (field: string) =>
	`The field ${field} has a schema that changes its value on the way. Use the schema of the value that you keep, such as Schema.Trimmed for Schema.Trim`;

const missing = (field: string) =>
	`The field ${field} can be missing from the record. Make it Schema.NullOr(...), so that it is empty instead`;

const constructed = (field: string) =>
	`The field ${field} has a default from Schema.withConstructorDefault, which only code that calls make gets. Use Schema.withDecodingDefaultKey, so that forms and commands get it too`;

const Size = Schema.Struct({ width: Schema.Int, height: Schema.Int });
const Visit = Schema.Struct({ id: Schema.String, name: Schema.String });

const REFUSED = {
	constructorDefault: [
		'rank: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(7)))',
		{ rank: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(7))) },
		constructed('rank')
	],
	struct: ['size: Size', { size: Size }, nested('size')],
	union: [
		'price: Schema.Union([Schema.Int, Schema.Literal("free")])',
		{ price: Schema.Union([Schema.Int, Schema.Literal('free')]) },
		nested('price')
	],
	structs: [
		'target: Schema.Union([Size, Schema.Null, Schema.Struct({ url: Schema.String })])',
		{ target: Schema.Union([Size, Schema.Null, Schema.Struct({ url: Schema.String })]) },
		nested('target')
	],
	array: ['parts: Schema.Array(Size)', { parts: Schema.Array(Size) }, nested('parts')],
	numbers: [
		'sizes: Schema.Array(Schema.Int)',
		{ sizes: Schema.Array(Schema.Int) },
		nested('sizes')
	],
	mixed: [
		'marks: Schema.Array(Schema.NullOr(Schema.String))',
		{ marks: Schema.Array(Schema.NullOr(Schema.String)) },
		nested('marks')
	],
	trimmedList: [
		'marks: Schema.Array(Schema.Trim)',
		{ marks: Schema.Array(Schema.Trim) },
		changing('marks')
	],
	optional: [
		'note: Schema.optionalKey(Schema.String)',
		{ note: Schema.optionalKey(Schema.String) },
		missing('note')
	],
	undefined: [
		'note: Schema.UndefinedOr(Schema.String)',
		{ note: Schema.UndefinedOr(Schema.String) },
		missing('note')
	],
	optionalFile: [
		"photo: Schema.optionalKey(Admin.Attachment({ accept: ['image/png'], most: '1 MB' }))",
		{ photo: Schema.optionalKey(Admin.Attachment({ accept: ['image/png'], most: '1 MB' })) },
		missing('photo')
	],
	optionalEntries: [
		'facts: Schema.optionalKey(Admin.Entries({ most: 10 }))',
		{ facts: Schema.optionalKey(Admin.Entries({ most: 10 })) },
		missing('facts')
	],
	optionalParts: [
		'visits: Schema.optionalKey(Admin.Parts(Visit, { title: "name" }))',
		{ visits: Schema.optionalKey(Admin.Parts(Visit, { title: 'name' })) },
		missing('visits')
	],
	optionalLanguages: [
		"about: Schema.optionalKey(Admin.Languages({ en: 'English', de: 'German' }).text(Schema.String))",
		{
			about: Schema.optionalKey(
				Admin.Languages({ en: 'English', de: 'German' }).text(Schema.String)
			)
		},
		missing('about')
	],
	revision: ['revision: Schema.Int', { revision: Schema.Int }, kept('revision')],
	archived: ['archived: Schema.Boolean', { archived: Schema.Boolean }, kept('archived')],
	archivedAt: ['archivedAt: Schema.Int', { archivedAt: Schema.Int }, kept('archivedAt')],
	archivedBy: ['archivedBy: Schema.String', { archivedBy: Schema.String }, kept('archivedBy')],
	tag: ['_tag: Schema.String', { _tag: Schema.String }, reserved('_tag')],
	and: ['AND: Schema.String', { AND: Schema.String }, reserved('AND')],
	or: ['OR: Schema.Boolean', { OR: Schema.Boolean }, reserved('OR')],
	not: ['NOT: Schema.String', { NOT: Schema.String }, reserved('NOT')],
	constructor: [
		'constructor: Schema.String',
		{ constructor: Schema.String },
		reserved('constructor')
	],
	trim: ['label: Schema.Trim', { label: Schema.Trim }, changing('label')],
	numberFromString: [
		'size: Schema.NumberFromString',
		{ size: Schema.NumberFromString },
		changing('size')
	],
	trimWithDefault: [
		'label: Schema.Trim.pipe(Schema.withDecodingDefaultKey(Effect.succeed("a")))',
		{ label: Schema.Trim.pipe(Schema.withDecodingDefaultKey(Effect.succeed('a'))) },
		changing('label')
	]
} as const;

const HEAD = `import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { RecordMissing, snapshotOf } from '#repo/source-domain';
import { ActingPerson, MayChangeRooms, MayOpenRooms } from './acting.ts';
import { Room } from './room.ts';
import { Records } from './records.ts';
const Size = Schema.Struct({ width: Schema.Int, height: Schema.Int });
`;
const VISIT = `import * as Admin from '#repo/core';
const Visit = Schema.Struct({ id: Schema.String, name: Schema.String });
`;

const declaring = (
	field: string
) => `${HEAD}${VISIT}export const Declared = Records.Aggregate('Thing', {
	schema: Schema.Struct({ id: Schema.String, ${field} }),
	right: MayOpenRooms
});
`;

const FLAT = `
		name: Schema.String.check(Schema.isMaxLength(10)),
		size: Schema.Int,
		wide: Schema.Boolean,
		color: Schema.NullOr(Schema.Literals(['red', 'blue'])),
		letter: Schema.Union([Schema.Literal('a'), Schema.Literal('b')]),
		brand: Schema.String.pipe(Schema.brand('Brand')),
		stage: Schema.Literals(['open', 'done']).pipe(
			Schema.withDecodingDefaultKey(Effect.succeed('open'))
		),
		rank: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(7))),
		marks: Schema.Array(Schema.String),
		walls: Schema.NullOr(Schema.Array(Schema.Literals(['north', 'south']))),
		roomId: Schema.NullOr(Schema.String).annotate({ admin: { relation: () => Room } })
	`;

const NO_ID = 'The field id is the key of the record, so the schema needs it as a text';
const KEYLESS = {
	missing: ['{ name: Schema.String }', { name: Schema.String }],
	nullable: ['{ id: Schema.NullOr(Schema.String) }', { id: Schema.NullOr(Schema.String) }],
	number: ['{ id: Schema.Int }', { id: Schema.Int }]
} as const;

const Thing = Schema.Struct({ id: Schema.String, name: Schema.String });
const Other = Schema.Struct({ id: Schema.String, label: Schema.String });
const rules = { StampThing: () => ({}) };
const stamping = (options: object = {}, event: Domain.Event.Any = stamped()) =>
	Domain.Command('StampThing', {
		middleware: [ActingPerson, MayChangeRooms],
		input: { id: Schema.String },
		events: [event],
		rejects: [RecordMissing],
		...options
	});
const stamped = (tag = 'ThingStamped', fields: Schema.Struct.Fields = snapshotOf(Thing)) =>
	Domain.Event(tag, fields);

const COMMAND = `middleware: [ActingPerson, MayChangeRooms] as const,
	input: { id: Schema.String },
	events: [Stamped],
	rejects: [RecordMissing]`;
const owning = ({
	event = `'ThingStamped', snapshotOf(Thing)`,
	tag = 'StampThing',
	command = COMMAND,
	decide = `decide: { ${tag}: () => ({}) }`
}: { readonly [part in 'event' | 'tag' | 'command' | 'decide']?: string }) => `${HEAD}
const Thing = Schema.Struct({ id: Schema.String, name: Schema.String });
const Other = Schema.Struct({ id: Schema.String, label: Schema.String });
class Stamped extends Domain.Event(${event}) {}
class Stamp extends Domain.Command('${tag}', { ${command} }) {}
export const Declared = Records.Aggregate('Thing', {
	schema: Thing,
	right: MayOpenRooms,
	commands: [Stamp],
	${decide}
});
`;

const taken = (tag: string) => `The aggregate makes ${tag} itself, so give yours another name`;
const NEEDS_SNAPSHOT =
	'StampThing needs one event, made with snapshotOf and the schema of the aggregate';

const OWN: Readonly<
	Record<string, readonly [Parameters<typeof owning>[0], object, string, string?]>
> = {
	'the name of a command of the helper': [
		{ tag: 'UpdateThing' },
		{
			commands: [
				Domain.Command('UpdateThing', {
					input: { id: Schema.String },
					events: [stamped()],
					rejects: [RecordMissing]
				})
			],
			decide: { UpdateThing: () => ({}) }
		},
		taken('UpdateThing')
	],
	'an event with a name of the helper': [
		{ event: `'ThingUpdated', snapshotOf(Thing)` },
		{ commands: [stamping({}, stamped('ThingUpdated'))], decide: rules },
		taken('ThingUpdated')
	],
	'an event without a snapshot': [
		{ event: `'ThingStamped'` },
		{ commands: [stamping({}, stamped('ThingStamped', {}))], decide: rules },
		NEEDS_SNAPSHOT
	],
	'an event with the snapshot of another schema': [
		{ event: `'ThingStamped', snapshotOf(Other)` },
		{ commands: [stamping({}, stamped('ThingStamped', snapshotOf(Other)))], decide: rules },
		NEEDS_SNAPSHOT
	],
	'an event with a value beside the snapshot': [
		{ event: `'ThingStamped', { ...snapshotOf(Thing), to: Schema.String }` },
		{
			commands: [
				stamping({}, stamped('ThingStamped', { ...snapshotOf(Thing), to: Schema.String }))
			],
			decide: rules
		},
		NEEDS_SNAPSHOT
	],
	'a reply of its own': [
		{ command: `${COMMAND}, reply: { name: Schema.String }` },
		{ commands: [stamping({ reply: { name: Schema.String } })], decide: rules },
		'StampThing has a reply, and the aggregate gives none for an own command. Leave the reply out'
	],
	'no answer for a hidden record': [
		{ command: COMMAND.replace('[RecordMissing]', '[]') },
		{ commands: [stamping({ rejects: [] })], decide: rules },
		'StampThing needs the rejection RecordMissing for a record that the person may not see'
	],
	'no right': [
		{ command: COMMAND.replace(', MayChangeRooms', '') },
		{ commands: [stamping({ middleware: [ActingPerson] })], decide: rules },
		'StampThing carries no right besides the session, so everybody who is signed in could send it. Add the right to its middleware'
	],
	'no entry in decide': [
		{ decide: 'decide: {}' },
		{ commands: [stamping()], decide: {} },
		'StampThing needs its rule in decide',
		"Property 'StampThing' is missing"
	],
	'no decide': [
		{ decide: '' },
		{ commands: [stamping()] },
		'StampThing needs its rule in decide',
		"Property 'decide' is missing"
	]
};

const RULED = ['nope', 'archived', 'revision', 'id'] as const;
const ruling = (field: string) => `${HEAD}export const Declared = Records.Aggregate('Thing', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
	right: MayOpenRooms,
	access: { name: { hidden: () => false }, ${field}: { hidden: () => true } }
});
`;

const SEEN = {
	aggregate: `Records.Aggregate('Thing', {
	schema: Staged,
	right: MayOpenRooms,
	sees: RULE
})`,
	'origin by hand': `Records.ByHand({
	aggregate: RoomRecord,
	schema: Staged,
	record: ({ room }) => ({ id: room.id, stage: 'live' as const }),
	sees: RULE
})`
};
const seeing = (declared: string, rule: string) => `${HEAD}import { RoomRecord } from './room.ts';
const Staged = Schema.Struct({ id: Schema.String, stage: Schema.Literals(['live', 'gone']) });
export const Declared = ${declared.replace('RULE', () => rule)};
`;
const SEES = [
	['a choice', "() => ({ stage: 'live' })", undefined],
	['a choice for some', "({ role }) => (role === 'office' ? {} : { stage: 'live' })", undefined],
	['two choices', "() => ({ OR: [{ stage: 'live' }, { stage: { in: ['gone'] } }] })", undefined],
	['a wrong choice', "() => ({ stage: 'lost' })", `Type '"lost"' is not assignable to type '`],
	['an unknown field', "() => ({ state: 'live' })", 'has no properties in common']
] as const;

const running = (middleware: string, many: boolean, place = 'actions: [Send]') => `${HEAD}
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Admin from '#repo/core';
class CurrentTenant extends Domain.RequestContext<CurrentTenant>()(
	'Demo/CurrentTenant',
	Schema.Struct({ id: Schema.String })
) {}
class InTenant extends RpcMiddleware.Service<InTenant, { provides: CurrentTenant }>()(
	'Demo/InTenant'
) {}
const Thing = Schema.Struct({ id: Schema.String, name: Schema.String });
class ThingSent extends Domain.Event('ThingSent', snapshotOf(Thing)) {}
class SendThing extends Domain.Command('SendThing', {
	middleware: [${middleware}],
	input: { id: Schema.String },
	events: [ThingSent],
	rejects: [RecordMissing]
}) {}
class ThingRecord extends Records.Aggregate('Thing', {
	schema: Thing,
	right: MayOpenRooms,
	commands: [SendThing],
	decide: { SendThing: () => ({ name: 'sent' }) }
}) {}
const Send = Admin.Action('Send', {
	command: SendThing,
	right: MayChangeRooms,
	on: ThingRecord.schema,
	many: ${many},
	title: 'Send',
	given: { id: 'id' }
});
export class Things extends Records.Resource('Things', {
	from: ThingRecord,
	right: MayOpenRooms,
	title: 'name',
	${place}
}) {}
`;

const joining = (count: number) => `${running('MayOpenRooms, MayChangeRooms', false)}
export const { views } = Records.all(${Array(count).fill('Things').join(', ')});
export const [first] = views;
`;

const modelling = (members: string) => `${running('MayOpenRooms, MayChangeRooms', true)}
class AddThing extends Domain.Command('AddThing', {
	input: { id: Schema.String },
	events: [ThingSent]
}) {}
class CreateThing extends Domain.Command('CreateThing', {
	input: { id: Schema.String },
	events: [ThingSent]
}) {}
class Addition extends Domain.Decision(AddThing, {
	reads: { thing: ThingRecord },
	keyOf: ({ id }) => ({ thing: id }),
	decide: () => []
}) {}
class Creation extends Domain.Decision(CreateThing, {
	reads: { thing: ThingRecord },
	keyOf: ({ id }) => ({ thing: id }),
	decide: () => []
}) {}
const all = Records.all(Things);
const twice = Records.all(Things, Things);
const [first, runs, ...others] = all.aggregates;
export const used = [Addition, Creation, twice, first, runs, others];
export class Shop extends Domain.Model('Shop', ${members}) {}
`;

const WHEN = [
	[
		'a value and a boolean of the record',
		`{ price: { while: { stage: ['live'], wide: [true] }, needed: true } }`,
		undefined
	],
	[
		'a value that the choice lacks',
		`{ price: { while: { stage: ['lost'] } } }`,
		`'"lost"' is not assignable`
	],
	[
		'a text as the deciding field',
		`{ price: { while: { name: ['a'] } } }`,
		`'name' does not exist`
	],
	[
		'a field that decides about itself',
		`{ stage: { while: { stage: ['live'] } } }`,
		`'stage' does not exist`
	],
	[
		'a field that the record lacks',
		`{ prize: { while: { stage: ['live'] } } }`,
		`'prize' does not exist`
	],
	['the id', `{ id: { while: { stage: ['live'] } } }`, `'id' does not exist`],
	[
		'fixed values of the fields',
		`{ price: { while: { wide: [true] }, else: 0 }, stage: { while: { wide: [true] }, else: 'gone' } }`,
		undefined
	],
	[
		'a fixed value that the choice lacks',
		`{ stage: { while: { wide: [true] }, else: 'lost' } }`,
		`'"lost"' is not assignable`
	]
] as const;
const using = (when: string) => `${HEAD}export const Declared = Records.Aggregate('Thing', {
	schema: Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		stage: Schema.NullOr(Schema.Literals(['live', 'gone'])),
		wide: Schema.Boolean,
		price: Schema.NullOr(Schema.Int)
	}),
	right: MayOpenRooms,
	when: ${when}
});
`;

const DERIVES = [
	[
		'a choice, a value that can be empty and a record of its own kind',
		`{ drive: 'machineId.drive', weight: 'machineId.weight', first: 'beforeId.name' }`,
		undefined
	],
	['a text for a number', `{ hours: 'machineId.name' }`, 'is not assignable to type'],
	[
		'a field that the other record lacks',
		`{ drive: 'machineId.motor' }`,
		'is not assignable to type'
	],
	[
		'a value that can be empty for a field that cannot',
		`{ hours: 'machineId.weight' }`,
		'is not assignable to type'
	],
	['a function', `{ hours: () => 3 }`, 'is not assignable to type'],
	['a field that the record lacks', `{ motor: 'machineId.drive' }`, 'is not assignable to type'],
	[
		'a path over a field that is no reference',
		`{ drive: 'name.drive' }`,
		'is not assignable to type'
	]
] as const;
const SUGGESTS = [
	[
		'a choice, a value that can be empty and a function over the others',
		`{ drive: 'machineId.drive', weight: 'machineId.weight', hours: ({ weight, name }) => name === undefined ? undefined : weight ?? 2 }`,
		undefined
	],
	['a text for a number', `{ hours: 'machineId.name' }`, 'is not assignable to type'],
	[
		'a field that the other record lacks',
		`{ drive: 'machineId.motor' }`,
		'is not assignable to type'
	],
	[
		'a value that can be empty for a field that cannot',
		`{ hours: 'machineId.weight' }`,
		'is not assignable to type'
	],
	[
		'a field that the record lacks',
		`{ motor: 'machineId.drive' }`,
		`'motor' does not exist in type`
	],
	['the id', `{ id: () => 'one' }`, `'id' does not exist in type`],
	[
		'a path over a field that is no reference',
		`{ drive: 'name.drive' }`,
		'is not assignable to type'
	],
	[
		'a function that answers a text for a number',
		`{ hours: () => 'three' }`,
		`Type 'string' is not assignable to type 'number'`
	],
	[
		'a function that reads a value without asking whether it is there',
		`{ hours: ({ weight, name }) => name.length + (weight ?? 0) }`,
		`'name' is possibly 'undefined'`
	]
] as const;
const repairing = (derives: string, kind = 'Aggregate', ends = '') => `${HEAD}
import * as Admin from '#repo/core';
const Drive = Admin.Choice({ electric: 'Electric', fuel: 'Fuel' });
class MachineRecord extends Records.Aggregate('Machine', {
	schema: Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		drive: Drive,
		weight: Schema.NullOr(Schema.Int),
		lastId: Schema.NullOr(
			Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => RepairRecord.schema))
		)
	}),
	right: MayOpenRooms
}) {}
export class RepairRecord extends Records.${kind}('Repair', {
	schema: Schema.Struct({
		${kind === 'Link' ? '' : 'id: Schema.String,'}
		name: Schema.String,
		machineId: Schema.String.pipe(Admin.refersTo(() => MachineRecord.schema)),
		roomId: Schema.String.pipe(Admin.refersTo(() => Room)),
		beforeId: Schema.NullOr(
			Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => RepairRecord.schema))
		),
		first: Schema.NullOr(Schema.String),
		drive: Schema.NullOr(Drive),
		weight: Schema.NullOr(Schema.Int),
		hours: Schema.Int
	}),
	${ends}
	right: MayOpenRooms,
	derives: ${derives}
}) {}
`;
const deriving = (derives: string, kind?: string, ends?: string) => `${repairing(
	derives,
	kind,
	ends
)}
type Sent = (typeof RepairRecord)['${kind === 'Link' ? 'Add' : 'Create'}']['Type'];
export const lacks: 'drive' extends keyof Sent ? false : true = true;
export const takes: 'hours' extends keyof Sent ? true : false = true;
export const changes: 'drive' extends keyof (typeof RepairRecord)['Update']['Type']['changes'] ? false : true = true;
`;
const suggesting = (suggests: string, kind?: string, ends?: string) => `${repairing(
	'{}',
	kind,
	ends
)}
export class Repairs extends Records.Resource('Repairs', {
	from: RepairRecord,
	right: MayOpenRooms,
	title: 'name',
	suggests: ${suggests}
}) {}
`;

let mistakes: ReturnType<typeof compile>;
beforeAll(() => {
	mistakes = compile({
		...Object.fromEntries(
			Object.entries(REFUSED).map(([name, [field]]) => [`refused-${name}`, declaring(field)])
		),
		...Object.fromEntries(
			Object.entries(KEYLESS).map(([name, [fields]]) => [
				`keyless-${name}`,
				`${HEAD}export const Declared = Records.Aggregate('Thing', {
	schema: Schema.Struct(${fields}),
	right: MayOpenRooms
});
`
			])
		),
		...Object.fromEntries(
			Object.entries(OWN).map(([name, [parts]]) => [`own-${name}`, owning(parts)])
		),
		...Object.fromEntries(RULED.map((field) => [`rule-${field}`, ruling(field)])),
		...Object.fromEntries(
			Object.entries(SEEN).flatMap(([kind, declared]) =>
				SEES.map(([name, rule]) => [`sees-${kind}-${name}`, seeing(declared, rule)])
			)
		),
		...Object.fromEntries(WHEN.map(([name, when]) => [`when-${name}`, using(when)])),
		...Object.fromEntries(DERIVES.map(([name, derives]) => [`derives-${name}`, deriving(derives)])),
		...Object.fromEntries(
			SUGGESTS.map(([name, suggests]) => [`suggests-${name}`, suggesting(suggests)])
		),
		'suggests-link': suggesting(
			`{ first: 'beforeId.name', hours: ({ weight }) => weight ?? undefined }`,
			'Link',
			`between: ['machineId', 'roomId'],`
		),
		'derives-link': deriving(
			`{ drive: 'machineId.drive', weight: 'machineId.weight' }`,
			'Link',
			`between: ['machineId', 'roomId'],`
		),
		flat: declaring(FLAT),
		own: owning({}),
		'many-person': running('MayOpenRooms, MayChangeRooms', true),
		'many-tenant': running('MayOpenRooms, MayChangeRooms, InTenant', true),
		'many-update': running('MayOpenRooms, MayChangeRooms, InTenant', true, 'update: Send'),
		'one-tenant': running('MayOpenRooms, MayChangeRooms, InTenant', false),
		joined: joining(70),
		'model-whole': modelling('all'),
		'model-own': modelling('{ ...all, decisions: [...all.decisions, Addition] }'),
		'model-taken': modelling('{ ...all, decisions: [...all.decisions, Creation] }'),
		'model-twice': modelling('twice'),
		'model-without': modelling('{ ...all, aggregates: [first, ...others] }')
	});
}, 0);

test.each(Object.entries(REFUSED))(
	'a schema with a field %s is a type error that names it, and the start says it with the record',
	(name, [, field, message]) => {
		const found = mistakes.get(`refused-${name}`) ?? [];
		expect(found.map((each) => each.message).join('\n')).toContain(message);
		const schema = Schema.Struct({ id: Schema.String, ...field });
		expect(() =>
			Records.Aggregate('Thing', { schema: schema as never, right: MayOpenRooms })
		).toThrow(expect.objectContaining({ message: atTheStart('Thing', message) }));
	}
);

test('a field and an input whose default comes later are refused, and the reason names the way out', () => {
	const later = Effect.delay(Effect.succeed('A'), 1);
	const code = Schema.String.pipe(Schema.withDecodingDefaultKey(later));
	const reason =
		'has a default that gives no value at once, and a form cannot wait for one. Use Effect.succeed or Effect.sync, or leave the default out and ask the person for the value';
	const schema = Schema.Struct({ id: Schema.String, code });
	expect(() => Records.Aggregate('Thing', { schema, right: MayOpenRooms })).toThrow(
		expect.objectContaining({ message: `The field code ${reason}` })
	);
});

test('a schema of texts, numbers, booleans, choices and references is accepted', () => {
	expect(mistakes.get('flat')).toEqual([]);
	const Flat = Schema.Struct({
		id: Schema.String,
		color: Schema.NullOr(Schema.Literals(['red', 'blue'])),
		letter: Schema.Union([Schema.Literal('a'), Schema.Literal('b')]),
		brand: Schema.String.pipe(Schema.brand('Brand')),
		stage: Schema.Literals(['open', 'done']).pipe(
			Schema.withDecodingDefaultKey(Effect.succeed('open' as const))
		),
		rank: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(7))),
		roomId: Schema.NullOr(Schema.String).annotate({ admin: { relation: () => Room } })
	});
	expect(() => Records.Aggregate('Thing', { schema: Flat, right: MayOpenRooms })).not.toThrow();
});

const told = (name: string) => (mistakes.get(name) ?? []).map(({ message }) => message).join('\n');

test.each(Object.entries(KEYLESS))(
	'a schema whose id is %s is a type error, and declaring it names the id',
	(name, [, fields]) => {
		expect(told(`keyless-${name}`)).toMatch(/\bid\b/);
		const schema = Schema.Struct(fields) as never;
		expect(() => Records.Aggregate('Thing', { schema, right: MayOpenRooms })).toThrow(
			expect.objectContaining({ message: NO_ID })
		);
	}
);

test.each(Object.entries(OWN))(
	'an own command with %s is a type error, and declaring it throws a reason',
	(name, [, options, message, typed = message]) => {
		expect(told(`own-${name}`)).toContain(typed);
		expect(() =>
			Records.Aggregate('Thing', { schema: Thing, right: MayOpenRooms, ...options } as never)
		).toThrow(expect.objectContaining({ message }));
	}
);

test('an own command with a right, a snapshot and its rule is accepted', () => {
	expect(mistakes.get('own')).toEqual([]);
	const options = { commands: [stamping()], decide: rules };
	expect(() =>
		Records.Aggregate('Thing', { schema: Thing, right: MayOpenRooms, ...options } as never)
	).not.toThrow();
});

test('an action on many whose command needs more than the person is a type error that names it', () => {
	expect(mistakes.get('many-person')).toEqual([]);
	expect(mistakes.get('one-tenant')).toEqual([]);
	for (const name of ['many-tenant', 'many-update'])
		expect(told(name)).toContain(
			'Send runs on many records, and a run knows the person alone. The middleware of its command also provides Demo/CurrentTenant: use one that provides the person alone, or leave many out'
		);
});

test.each(RULED)(
	'an access rule for %s, which nobody asks, is a type error, and declaring it names the field',
	(field) => {
		expect(told(`rule-${field}`)).toContain(`Nobody asks an access rule for ${field}`);
		const access = { [field]: { hidden: () => true } };
		expect(() =>
			Records.Aggregate('Thing', { schema: Thing, right: MayOpenRooms, access } as never)
		).toThrow(expect.objectContaining({ message: expect.stringContaining(`rule for ${field}`) }));
	}
);

describe.each(Object.keys(SEEN))('a rule for the rows of an %s', (kind) => {
	test.each(SEES)(
		'with %s is written without a cast, or names the mistake',
		(name, rule, message) => {
			const found = mistakes.get(`sees-${kind}-${name}`) ?? [];
			if (message === undefined) return expect(found).toEqual([]);
			const line = seeing(SEEN[kind as keyof typeof SEEN], rule)
				.split('\n')
				.indexOf(`	sees: ${rule}`);
			expect(found).toEqual([{ line: line + 1, message: expect.stringContaining(message) }]);
		}
	);
});

test.each(DERIVES)('derives with %s', (name, _, message) => {
	const said = told(`derives-${name}`);
	if (message === undefined) expect(said).toBe('');
	else expect(said).toContain(message);
});

test.each(SUGGESTS)('suggests with %s', (name, _, message) => {
	const said = told(`suggests-${name}`);
	if (message === undefined) expect(said).toBe('');
	else expect(said).toContain(message);
});

test('suggests on a link takes a path and a function', () => {
	expect(told('suggests-link')).toBe('');
});

test('derives on a link takes its ends, and no command of it takes the copy', () => {
	expect(told('derives-link')).toBe('');
});

test.each(WHEN)('when takes or refuses %s', (name, when, message) => {
	const found = mistakes.get(`when-${name}`) ?? [];
	if (message === undefined) return expect(found).toEqual([]);
	const line = using(when).split('\n').indexOf(`	when: ${when}`) + 1;
	expect(found).toEqual([{ line, message: expect.stringContaining(message) }]);
});

test('an own command that takes a field with an access rule needs the rejection for it', () => {
	const declared = (rejects: readonly unknown[], input: object) => () =>
		Records.Aggregate('Thing', {
			schema: Thing,
			right: MayOpenRooms,
			access: { name: { readOnly: () => true } },
			commands: [stamping({ rejects, input: { id: Schema.String, ...input } })],
			decide: rules
		} as never);
	const message = expect.stringContaining(
		'StampThing takes name, which has an access rule, so it needs the rejection FieldClosed'
	);
	for (const input of [
		{ name: Schema.String },
		{ changes: Schema.Struct({ name: Schema.optionalKey(Schema.String) }) }
	]) {
		expect(declared([RecordMissing], input)).toThrow(expect.objectContaining({ message }));
		expect(declared([RecordMissing, FieldClosed], input)).not.toThrow();
	}
	expect(declared([RecordMissing], { label: Schema.String })).not.toThrow();

	const Named = Schema.Struct({ name: Schema.String });
	const unread = expect.stringContaining(
		'StampThing may take name in a place where nobody asks its access rule'
	);
	for (const input of [
		{ changes: Named.pipe(Schema.withDecodingDefaultKey(Effect.succeed({ name: '' }))) },
		{ changes: Schema.Union([Named, Schema.Struct({ label: Schema.String })]) },
		{ changes: Schema.Struct({ deep: Named }) },
		{ changes: Schema.Array(Named) },
		{ changes: Schema.Record(Schema.String, Schema.String) },
		{ name: Schema.Struct({ label: Schema.String }) }
	])
		expect(declared([RecordMissing, FieldClosed], input)).toThrow(
			expect.objectContaining({ message: unread })
		);

	const twice = { name: Schema.String, changes: Schema.optionalKey(Named) };
	expect(declared([RecordMissing, FieldClosed], twice)).toThrow('StampThing takes name twice');
});

test('an own command takes a text in several languages by language, or under another name', () => {
	const Title = Admin.Languages({ en: 'English', de: 'German' }).text(Schema.String);
	const schema = Schema.Struct({ ...Thing.fields, title: Title });
	const declared = (input: object) => () =>
		Records.Aggregate('Thing', {
			schema,
			right: MayOpenRooms,
			commands: [
				stamping(
					{ input: { id: Schema.String, ...input } },
					stamped('ThingStamped', snapshotOf(schema))
				)
			],
			decide: rules
		} as never);
	for (const title of [Schema.String, Schema.Array(Schema.String), Schema.NullOr(Title)])
		expect(declared({ title })).toThrow(
			'StampThing takes title without its languages, so nobody can say which text a person changes. Make the input with Admin.changesOf, or give it another name'
		);
	expect(declared(Admin.changesOf({ title: Title }))).not.toThrow();
	expect(declared({ changes: Schema.Struct(Admin.changesOf({ title: Title })) })).not.toThrow();
	expect(declared({ english: Schema.String })).not.toThrow();
});

test('an aggregate refuses a check over all languages of a text', () => {
	const Title = Admin.Languages({ en: 'English', de: 'German' }).text(Schema.String);
	const title = Title.check(Schema.makeFilter(({ en, de }) => en !== de));
	const schema = Schema.Struct({ ...Thing.fields, title });
	expect(() => Records.Aggregate('Thing', { schema, right: MayOpenRooms })).toThrow(
		'The field title has a check over all its languages, and a change has only some of them. Put the check on the schema of the record'
	);
});

test('an own command that takes a reference needs the rejection for one that nobody offers', () => {
	const roomId = Schema.String.annotate({ admin: { relation: () => Room } });
	const declared = (rejects: readonly unknown[], input: object, fields: object = {}) => {
		const schema = Schema.Struct({ ...Thing.fields, ...fields });
		const command = stamping(
			{ rejects, input: { id: Schema.String, ...input } },
			stamped('ThingStamped', snapshotOf(schema))
		);
		return () =>
			Records.Aggregate('Thing', {
				schema,
				right: MayOpenRooms,
				commands: [command],
				decide: rules
			} as never);
	};
	const message = expect.stringContaining(
		'StampThing takes roomId, which refers to another record, so it needs the rejection ReferenceRefused'
	);
	for (const declaring of [
		(rejects: readonly unknown[]) => declared(rejects, { roomId }),
		(rejects: readonly unknown[]) => declared(rejects, { roomId: Schema.String }, { roomId }),
		(rejects: readonly unknown[]) => declared(rejects, { changes: Schema.Struct({ roomId }) })
	]) {
		expect(declaring([RecordMissing])).toThrow(expect.objectContaining({ message }));
		expect(declaring([RecordMissing, ReferenceRefused])).not.toThrow();
	}
	expect(declared([RecordMissing], {}, { roomId })).not.toThrow();

	const both = [RecordMissing, ReferenceRefused];
	const Plain = Schema.Struct({ roomId: Schema.String });
	const Renamed = Schema.Struct({ to: roomId });
	for (const input of [
		{ inner: Schema.Struct({ deep: Plain }) },
		{ inner: Schema.Struct({ deep: Renamed }) },
		{ inner: Schema.Array(Renamed) },
		{ inner: Schema.Record(Schema.String, roomId) }
	])
		expect(declared(both, input, { roomId })).toThrow('StampThing takes a reference inside ');
	expect(
		declared(both, { counts: Schema.Record(Schema.String, Schema.Int) }, { roomId })
	).not.toThrow();
	const twice = { from: Renamed, to: Renamed };
	expect(declared(both, twice, { roomId })).toThrow('StampThing takes to twice');
	const renamed = { from: Schema.Struct({ from: roomId }), to: Renamed };
	expect(declared(both, renamed, { roomId })).not.toThrow();
});

test.each(['a struct', 'a class'])(
	'an own command needs the rejection for the check on the whole record of %s',
	(kind) => {
		const Trip = Schema.Struct({ id: Schema.String, from: Schema.Int, to: Schema.Int });
		const Checked = Trip.check(Schema.makeFilter(({ from, to }) => from < to));
		class OfChecked extends Schema.Class<OfChecked>('OfChecked')(Checked) {}
		const schema: typeof Trip | typeof OfChecked = kind === 'a class' ? OfChecked : Checked;
		const declared = (rejects: readonly Schema.Constraint[]) => () =>
			Records.Aggregate('Trip', {
				schema,
				right: MayOpenRooms,
				commands: [stamping({ rejects }, stamped('TripStamped', snapshotOf(schema)))],
				decide: rules
			} as never);
		expect(declared([RecordMissing])).toThrow(
			'StampThing may store values that the check on the whole record refuses, so it needs the rejection RecordUnfit'
		);
		expect(declared([RecordMissing, RecordUnfit])).not.toThrow();
	}
);

test('a command written by hand needs the same rejection when it takes a field of the record', () => {
	const declared = (rejects: Array<typeof RecordUnfit>, input: Schema.Struct.Fields) => () => {
		class SetRoom extends Domain.Command('SetRoom', {
			middleware: [ActingPerson, MayChangeRooms],
			input,
			events: [RoomChanged],
			rejects
		}) {}
		const SetIt = Admin.Action('Set', {
			command: SetRoom,
			right: MayChangeRooms,
			on: Room,
			title: 'Set'
		});
		return Records.Resource('Rooms', {
			from: Records.ByHand({ ...RoomRules, aggregate: RoomRecord, record: ({ room }) => room }),
			right: MayOpenRooms,
			title: 'name',
			actions: [SetIt]
		} as never);
	};
	const message =
		'SetRoom may store values that the check on the whole record refuses, so it needs the rejection RecordUnfit';
	const { changes } = ChangeRoom.fields;
	expect(declared([], { changes })).toThrow(expect.objectContaining({ message }));
	expect(declared([RecordUnfit], { changes })).not.toThrow();
	expect(declared([], { roomId: Schema.String })).not.toThrow();
	expect(declared([], { id: Schema.String })).not.toThrow();
});

test('the rules of a record written by hand take its check apart from its schema', () => {
	const schema = Room.check(Schema.makeFilter(({ name }) => name !== 'Lobby'));
	const reason = 'Give schema without the check, and the check itself as checks: ';
	expect(() => Records.Rules({ schema })).toThrow(reason);
	expect(() =>
		Records.ByHand({ schema, aggregate: RoomRecord, record: ({ room }) => room })
	).toThrow(reason);
});

test('Records.all takes 70 resources', () => {
	expect(mistakes.get('joined')).toEqual([]);
});

test('a model takes all parts of Records.all, also beside an own decision', () => {
	expect(mistakes.get('model-whole')).toEqual([]);
	expect(mistakes.get('model-own')).toEqual([]);
});

test.each([
	[
		'an own decision with a taken name',
		'taken',
		'CreateThing is already implemented by another decision'
	],
	['the same resource twice', 'twice', 'Records.all takes Things twice'],
	['one aggregate missing', 'without', "reads PilasterRun, which is not in the model's aggregates"]
])('a model with %s is a type error', (_, name, message) => {
	expect(told(`model-${name}`)).toContain(message);
});

test('the editor offers each field for sorts', () => {
	const sorting = running('MayOpenRooms, MayChangeRooms', false, "sorts: ['|']");
	const fields = expect.arrayContaining(['id', 'name', 'archivedAt', 'createdAt', 'changedAt']);
	expect(offered(sorting)).toEqual(fields);
	const starting = running('MayOpenRooms, MayChangeRooms', false, "sort: { by: '|' }");
	expect(offered(starting)).toEqual(fields);
});
