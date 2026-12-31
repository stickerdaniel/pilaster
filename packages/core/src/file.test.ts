import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const manual = { key: 'Tool/drill/a', name: 'Manual.pdf', type: 'application/pdf', size: 4 };
const picture = { key: 'Tool/drill/b', name: 'Front.png', type: 'image/png', size: 7 };

const Picture = Schema.Struct({
	id: Schema.String,
	about: Schema.String,
	file: Admin.Attachment({ accept: ['image/*'], most: '2 MB' })
});
const fields = {
	id: Schema.String,
	name: Schema.String,
	manual: Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '20 MB' })),
	gallery: Admin.Parts(Picture, { title: 'about' })
};
const Tool = Schema.Struct(fields);
const front = { id: 'p1', about: 'From the front', file: picture };
const record = { id: 'drill', name: 'Drill', manual, gallery: [front] };

describe('what a file field declares', () => {
	test('its limits, in the record and in a part', () => {
		expect(Admin.fileFieldsOf(fields)).toEqual([
			['manual', { accept: ['application/pdf'], most: 20_000_000 }],
			['gallery.file', { accept: ['image/*'], most: 2_000_000 }]
		]);
		expect(Admin.fieldOf('manual', fields.manual)).toMatchObject({ kind: 'file', optional: true });
	});

	test('which types it takes', () => {
		const taken = (accept: readonly string[], type: string) =>
			Admin.isAccepted({ accept, most: 1 }, type);
		expect(taken([], 'text/html')).toBe(true);
		expect(taken(['image/*'], 'image/png')).toBe(true);
		expect(taken(['image/*'], 'imagery/png')).toBe(false);
		expect(taken(['application/pdf'], 'application/pdfx')).toBe(false);
	});

	test.each(['.pdf', '*/*', 'pdf', 'Image/PNG', 'text/html; charset=utf-8'])(
		'the start refuses to accept %s',
		(type) => {
			expect(() => Admin.Attachment({ accept: [type], most: 1 })).toThrow(
				`A file field accepts types such as application/pdf or image/*, and ${type} is none of them`
			);
		}
	);

	test('the shape of a picture and its smallest part', () => {
		const shape = { width: 3, height: 2 };
		const setupOf = (field: Schema.Constraint) => Admin.fileIn(Schema.NullOr(field));
		expect(setupOf(Admin.Picture({ most: 1, shape, leastWidth: 600 }))).toMatchObject({
			shape,
			leastWidth: 600
		});
		expect(setupOf(Admin.Picture({ most: 1, shape }))).not.toHaveProperty('leastWidth');
		expect(setupOf(Admin.Picture({ most: 1 }))).not.toHaveProperty('shape');
	});

	test.each([
		[0, 2],
		[3, -2],
		[1.5, 1],
		[3, Infinity]
	])('the start refuses the shape %s to %s', (width, height) => {
		expect(() => Admin.Picture({ most: 1, shape: { width, height } })).toThrow(
			`The shape of a picture has whole numbers above 0, and ${width} to ${height} is none`
		);
	});

	test.each([0, 600.5, 6000])('the start refuses a smallest part %s pixels wide', (leastWidth) => {
		const shape = { width: 3, height: 2 };
		expect(() => Admin.Picture({ most: 1, shape, leastWidth })).toThrow(
			`at most 16 megapixels, and leastWidth: ${leastWidth} is none`
		);
	});

	test.each([{ shape: { width: 3, height: 2 } }, { leastWidth: 600 }])(
		'the start refuses %j on a field that takes other files',
		(options) => {
			const given = { accept: ['image/*'], most: 1, ...options };
			expect(() => Admin.Attachment(given)).toThrow(
				'Admin.Attachment takes no shape and no leastWidth'
			);
		}
	);

	test.each([0, -1, '0 MB', '6 GB', 1.5] as const)('the start refuses at most %s', (most) => {
		expect(() => Admin.Attachment({ most })).toThrow('A file has 1 byte to 5 GB');
	});
});

test('each file of a record is found with the path of its field', () => {
	expect(Admin.filesIn(fields, record)).toEqual([
		{ field: 'manual', file: manual },
		{ field: 'gallery.file', file: picture }
	]);
	expect(Admin.filesIn(fields, { ...record, manual: null, gallery: [] })).toEqual([]);
});

test('another file in a part is sent as a whole, and the server takes the change', () => {
	const next = { ...front, file: { ...picture, key: 'Tool/drill/c' } };
	const change = Admin.partsChange([front], [next]);
	expect(change.changed).toEqual({ p1: { file: next.file } });
	const sent = { gallery: change };
	const changes = Schema.Struct(Admin.changesOf({ gallery: fields.gallery }));
	expect(Schema.decodeUnknownSync(Schema.toType(changes))(sent)).toEqual(sent);
	expect(Admin.mergedInto(fields, record, sent)).toEqual({ gallery: [next] });
});

test('a form asks for a file as for each other field', () => {
	const action = Admin.Action('EditTool', {
		title: 'Edit',
		command: command('EditTool', Admin.partsOf(fields)),
		right: MayEnter,
		on: Tool,
		given: { id: 'id' }
	});
	expect(Admin.inputsOf(action, Tool).map(({ id, kind }) => [id, kind])).toEqual([
		['name', 'text'],
		['manual', 'file'],
		['gallery', 'parts']
	]);
});

test('a file input belongs to the field with its name, or to the one with its schema', () => {
	const fieldFor = (input: string, schema: Schema.Constraint = fields.manual) =>
		Admin.fileFieldFor(Tool, input, Admin.fileIn(schema));
	expect(fieldFor('manual')).toBe('manual');
	expect(fieldFor('paper')).toBe('manual');
	expect(fieldFor('photo', Picture.fields.file)).toBe('gallery.file');
	expect(fieldFor('paper', Admin.Attachment({ most: '1 MB' }))).toBeUndefined();
	const Twice = Schema.Struct({ ...fields, guide: fields.manual });
	expect(Admin.fileFieldFor(Twice, 'paper', Admin.fileIn(fields.manual))).toBeUndefined();
});

describe('an own command that takes a file is refused where it is declared', () => {
	const declaring =
		(input: Schema.Struct.Fields, options: object = {}) =>
		() =>
			Admin.Resource('Tools', {
				schema: Tool,
				right: MayEnter,
				reads,
				title: 'name',
				actions: [
					Admin.Action('Hand', {
						title: 'Hand over',
						command: command('HandTool', { id: Schema.String, ...input }),
						right: MayEnter,
						on: Tool,
						given: { id: 'id' },
						...options
					} as never)
				]
			} as never);

	test('when nothing says for which field the file is', () => {
		expect(declaring({ paper: Schema.NullOr(Admin.Attachment({ most: '1 MB' })) })).toThrow(
			'The input paper of Hand takes a file for no field of Tools'
		);
		expect(declaring({ paper: fields.manual })).not.toThrow();
	});

	test('when it names no record that keeps the file', () => {
		const paper = { paper: fields.manual };
		expect(declaring(paper, { on: undefined, given: {} })).toThrow('takes a file for no record');
		expect(declaring(paper, { on: undefined, given: { id: Admin.NewId } })).not.toThrow();
	});

	test('when it runs on many records and each needs a file', () => {
		expect(declaring({ paper: fields.manual }, { many: true })).toThrow(
			'The input paper of HandTool holds parts or a file, and a form for many records does not ask for them'
		);
		const optional = { paper: Schema.optionalKey(fields.manual) };
		expect(declaring(optional, { many: true })).not.toThrow();
	});
});
