import * as Schema from 'effect/Schema';
import { beforeAll, expect, test } from 'vitest';
import { MayOpenRooms } from './acting.ts';
import { Room } from './directory.ts';
import { Records } from './records.ts';
import { compile } from './testing/compile.ts';

const nested = (field: string) =>
	`The field ${field} holds more than one plain value. Records.Aggregate takes texts, numbers, booleans, choices and references, each also as NullOr. Declare an aggregate with other fields by hand`;
const kept = (field: string) =>
	`The aggregate keeps the field ${field} itself, so leave it out of the schema or give yours another name`;

const Size = Schema.Struct({ width: Schema.Int, height: Schema.Int });

const REFUSED = {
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
	optional: [
		'note: Schema.optionalKey(Schema.String)',
		{ note: Schema.optionalKey(Schema.String) },
		nested('note')
	],
	revision: ['revision: Schema.Int', { revision: Schema.Int }, kept('revision')],
	archived: ['archived: Schema.Boolean', { archived: Schema.Boolean }, kept('archived')]
} as const;

const HEAD = `import * as Schema from 'effect/Schema';
import { MayOpenRooms } from './acting.ts';
import { Room } from './directory.ts';
import { Records } from './records.ts';
const Size = Schema.Struct({ width: Schema.Int, height: Schema.Int });
`;

const declaring = (field: string) => `${HEAD}export const Declared = Records.Aggregate('Thing', {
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
		roomId: Schema.NullOr(Schema.String).annotate({ admin: { relation: () => Room } })
	`;

let mistakes: ReturnType<typeof compile>;
beforeAll(() => {
	mistakes = compile({
		...Object.fromEntries(
			Object.entries(REFUSED).map(([name, [field]]) => [`refused-${name}`, declaring(field)])
		),
		flat: declaring(FLAT)
	});
}, 120_000);

test.each(Object.entries(REFUSED))(
	'a schema with a field %s is a type error that names it, and declaring it throws the same text',
	(name, [, field, message]) => {
		const found = mistakes.get(`refused-${name}`) ?? [];
		expect(found.map((each) => each.message).join('\n')).toContain(message);
		const schema = Schema.Struct({ id: Schema.String, ...field });
		expect(() =>
			Records.Aggregate('Thing', { schema: schema as never, right: MayOpenRooms })
		).toThrow(expect.objectContaining({ message }));
	}
);

test('a schema of texts, numbers, booleans, choices and references is accepted', () => {
	expect(mistakes.get('flat')).toEqual([]);
	const Flat = Schema.Struct({
		id: Schema.String,
		color: Schema.NullOr(Schema.Literals(['red', 'blue'])),
		letter: Schema.Union([Schema.Literal('a'), Schema.Literal('b')]),
		brand: Schema.String.pipe(Schema.brand('Brand')),
		roomId: Schema.NullOr(Schema.String).annotate({ admin: { relation: () => Room } })
	});
	expect(() => Records.Aggregate('Thing', { schema: Flat, right: MayOpenRooms })).not.toThrow();
});
