import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { MayEnter, reads } from './testing/loans.ts';

const { text } = Admin.Languages({ en: 'English', de: 'German' });
const Crate = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	made: Schema.String.annotate({ admin: { kind: 'date' } }),
	weight: Schema.Finite,
	origin: Admin.Country(),
	price: Admin.Money('EUR'),
	color: Admin.Choice({ red: 'Red', blue: 'Blue' }),
	state: Schema.Literals(['open', 'closed']).annotate({ admin: { as: 'badge' } }),
	open: Schema.Boolean,
	notes: Schema.String.annotate({ admin: { kind: 'longText' } }),
	label: text(Schema.String),
	inside: Schema.String.annotate({ admin: { relation: (): Admin.RecordSchema => Crate } }),
	beside: Schema.Array(
		Schema.String.annotate({ admin: { relation: (): Admin.RecordSchema => Crate } })
	),
	tags: Admin.Tags({ most: 3 }),
	manual: Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '1 MB' }))
});

const cratesWith = (subtitle: string) =>
	Admin.Resource('Crates', {
		schema: Crate,
		right: MayEnter,
		reads,
		title: 'name',
		subtitle: subtitle as 'id'
	});

test.each(['id', 'made', 'weight', 'origin', 'price', 'color', 'inside'])(
	'the field %s can stand below the title',
	(field) => {
		expect(cratesWith(field).subtitle).toBe(field);
	}
);

test.each(['state', 'open', 'notes', 'label', 'beside', 'tags', 'manual', 'name'])(
	'the field %s below the title stops the admin at the start with one sentence',
	(field) => {
		expect(() => cratesWith(field)).toThrow(
			`The subtitle of Crates is ${field}. Use another short text, a number, a time, a choice or one reference`
		);
	}
);
