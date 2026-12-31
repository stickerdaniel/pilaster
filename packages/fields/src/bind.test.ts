import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { bindFields, fieldTypes } from './internal.ts';

class MayRead extends RpcMiddleware.Service<MayRead>()('Test/MayRead') {}
const read = { kind: 'Query', queryName: 'Read', middleware: [MayRead] } as const;

const Person = Schema.Struct({ id: Schema.String, name: Schema.String });
const Visit = Schema.Struct({
	id: Schema.String,
	guestId: Schema.String.annotate({ admin: { relation: () => Person, as: 'person' } }),
	hostId: Schema.String.annotate({ admin: { relation: () => Person, follows: ['guest'] } }),
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	mood: Schema.String.annotate({ admin: { kind: 'emoji' } }),
	badges: Schema.Int,
	vip: Schema.Boolean,
	slug: Admin.Slug({ from: 'guest' }),
	country: Admin.Country(),
	colours: Schema.Array(Schema.Literals(['red', 'blue'])),
	roomIds: Schema.Array(Schema.String),
	helperIds: Schema.Array(
		Schema.String.annotate({ admin: { relation: () => Person, follows: ['hostId'] } })
	)
});

const starts = (
	{
		create,
		...options
	}: {
		readonly list: ReadonlyArray<Admin.FieldOf<typeof Visit>>;
		readonly filters?: ReadonlyArray<'at' | 'country' | 'colours' | 'vip'>;
		readonly create?: Admin.AnyAction;
	},
	types: Parameters<typeof bindFields>[1] = fieldTypes
) => {
	const Visits: Admin.AnyResource = Admin.Resource('Visits', {
		schema: Visit,
		right: MayRead,
		reads: { list: read, total: read, lastPage: read, record: read },
		title: 'id',
		detail: [],
		...options
	});
	const panel: Admin.AnyPanel = Admin.Panel('Test', {
		serves: { commands: create ? [create.command] : [] },
		resources: [{ ...Visits, create }]
	});
	return () => bindFields(panel, types);
};

test('a panel whose fields all have a type starts', () => {
	expect(starts({ list: ['id', 'guestId', 'at', 'badges'] })).not.toThrow();
});

test('a kind the registry lacks stops the start with the name of the field', () => {
	expect(starts({ list: ['mood'] })).toThrow(/^The field mood needs the field type emoji/);
	const others = Struct.omit(fieldTypes, ['person']);
	expect(starts({ list: ['guestId'] }, others)).toThrow(/^The field guestId needs .* person/);
	expect(starts({ list: ['mood'] }, { ...fieldTypes, emoji: fieldTypes.text })).not.toThrow();
});

test('a plain list of texts stops the start, because it says neither choices nor tags', () => {
	expect(starts({ list: ['roomIds'] })).toThrow(
		'The schema of roomIds does not say how to show it. Annotate it with admin: { kind }.'
	);
});

test('a filter on a field without one, and a field that follows nothing, stop the start', () => {
	const others = { ...fieldTypes, boolean: Struct.omit(fieldTypes.boolean, ['filter']) };
	expect(starts({ list: ['id'], filters: ['vip'] }, others)).toThrow(
		/^The field vip of Visits is a filter/
	);
	expect(starts({ list: ['id'], filters: ['vip'] })).not.toThrow();
	expect(starts({ list: ['at'], filters: ['at', 'country', 'colours'] })).not.toThrow();
	expect(starts({ list: ['hostId'] })).toThrow(/^The field hostId of Visits follows guest/);
	expect(starts({ list: ['slug'] })).toThrow(
		'The field slug of Visits follows guest, which is no field.'
	);
});

test('a list of references that follows another field stops the start', () => {
	expect(starts({ list: ['helperIds'] })).toThrow(
		'The field helperIds of Visits holds a list of references, so it cannot follow another field.'
	);
});

test('an input that needs a missing kind stops the start, before a form is open', () => {
	const Greet = Admin.Action('Greet', {
		command: Object.assign(Schema.TaggedStruct('GreetGuest', { mood: Visit.fields.mood }), {
			kind: 'Command' as const,
			tag: 'GreetGuest',
			middleware: [MayRead] as const,
			rejects: [] as const,
			reply: undefined
		}),
		right: MayRead,
		title: 'Greet a guest'
	});
	const { emoji, ...types } = { ...fieldTypes, emoji: fieldTypes.text };
	expect(starts({ list: ['id'], create: Greet }, types)).toThrow(
		/^The field mood needs the field type emoji/
	);
	expect(starts({ list: ['id'], create: Greet }, { ...types, emoji })).not.toThrow();
});
