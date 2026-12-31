import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordArchived, RecordMissing, RecordUnfit, snapshotOf } from './index.ts';
import { MayPlan, Records, SignedIn } from './testing/asking.ts';
import { MakerRecord } from './testing/events.ts';

const makerId = Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema));
const Named = { id: Schema.String, name: Schema.String };
const Fair = Schema.Struct({
	...Named,
	tickets: Admin.Choice({ free: 'Free', sold: 'For sale' }),
	loud: Schema.Boolean,
	price: Schema.NullOr(Schema.Int),
	pay: Schema.NullOr(Admin.Choice({ cash: 'Cash', card: 'By card' })),
	code: Schema.NullOr(Admin.Secret(Schema.String)),
	pin: Admin.Secret(Schema.String),
	places: Schema.Int.check(Schema.isGreaterThan(0)),
	makerId: Schema.NullOr(makerId),
	makerIds: Schema.Array(makerId),
	poster: Schema.NullOr(Admin.Attachment({ accept: ['image/png'], most: '1 MB' })),
	visits: Admin.Parts(Schema.Struct({ ...Named, price: Schema.Int }), { title: 'name' }),
	stands: Admin.Parts(Schema.Struct({ ...Named, makerId }), { title: 'name' })
});
const sold = { while: { tickets: ['sold'] } };
const declare = (when: object, options: object = {}) =>
	Records.Aggregate('Fair', { schema: Fair, right: MayPlan, when: when as never, ...options });

test.each([
	[
		'a field without an empty value',
		{ places: sold },
		'has places, and its schema takes no empty value. Make it Schema.NullOr(...) or name a value with else, so that it can be out of use'
	],
	[
		'a needed yes or no',
		{ loud: { ...sold, needed: true } },
		'has loud with needed, and false is its empty value. Make it Schema.NullOr(Schema.Boolean), so that "No" is an answer'
	],
	[
		'a text that decides',
		{ price: { while: { name: ['a'] } } },
		'has price, which depends on name. It can depend on a choice or a yes or no'
	],
	[
		'a secret that decides',
		{ price: { while: { pin: ['1234'] } } },
		'has price, which depends on pin, a secret. Whether price is in use would tell its value. It can depend on a choice or a yes or no'
	],
	[
		'a secret that decides by being empty',
		{ price: { while: { code: [null] } } },
		'has price, which depends on code, a secret. Whether price is in use would tell its value. It can depend on a choice or a yes or no'
	],
	[
		'a secret without an empty value',
		{ pin: sold },
		'has pin, and its schema takes no empty value. Make it Schema.NullOr(...), so that it can be out of use'
	],
	[
		'a value that the choice lacks',
		{ price: { while: { tickets: ['sond'] } } },
		'has price, which waits for tickets to be sond, and tickets has no such value'
	],
	[
		'an empty list of values',
		{ price: { while: { tickets: [] } } },
		'has price, which waits for no value of tickets. Name one, or leave price out'
	],
	[
		'a list of references',
		{ makerIds: sold },
		'has makerIds, a list of references. Emptying it would drop the records that a person may not see, so leave it out'
	],
	[
		'a list of parts that hold a reference',
		{ stands: sold },
		'has stands, a list whose parts refer to other records. Emptying it would drop the records that a person may not see, so leave it out'
	],
	['no condition', { price: { while: {} } }, 'has price without a condition. Leave it out'],
	['the id', { id: sold }, 'has id, the key of the record. Take another field of the record'],
	[
		'a field of a part',
		{ 'visits.price': sold },
		'has visits.price, a field of a part. Take a field of the record itself'
	],
	[
		'a field that the record lacks',
		{ prize: sold },
		'has prize, which is no field of the record. Take a field of the record itself'
	],
	[
		'another option',
		{ price: { ...sold, need: true } },
		'has price with need. It takes while, needed and else'
	],
	[
		'a fixed value that a check of the field refuses',
		{ places: { ...sold, else: 0 } },
		'has places with else: 0, and its schema refuses this value. Take one that a person may enter there'
	],
	[
		'a fixed value that the choice lacks',
		{ pay: { ...sold, else: 'coins' } },
		'has pay with else: "coins", and its schema refuses this value. Take one that a person may enter there'
	],
	[
		'a fixed reference',
		{ makerId: { ...sold, else: 'acme' } },
		'has makerId with else, and it is a reference. Leave else out, and it is empty while out of use'
	],
	[
		'a fixed file',
		{ poster: { ...sold, else: null } },
		'has poster with else, and it is a file. Leave else out, and it is empty while out of use'
	],
	[
		'a fixed list of parts',
		{ visits: { ...sold, else: [] } },
		'has visits with else, and it is a list of parts. Leave else out, and it is empty while out of use'
	]
])('the start refuses %s in when', (_, when, reason) => {
	expect(() => declare(when)).toThrow(`when of Fair ${reason}`);
});

test.each([
	['a text', 'made-up text'],
	['a box', { subject: 'Fair/1', box: 'plain."made-up text"' }],
	['null', null]
])('the start refuses a fixed secret, and %s stands in no sentence', (_, fixed) => {
	const starting = () => declare({ code: { ...sold, else: fixed } });
	expect(starting).toThrow(
		'when of Fair has code with else, and it is a secret. Leave else out, and it is empty while out of use'
	);
	expect(starting).not.toThrow('made-up');
});

test('the start refuses fields that wait for each other, and names the circle', () => {
	expect(() =>
		declare({
			price: sold,
			pay: { while: { loud: [true] } },
			loud: { while: { pay: ['card'] } }
		})
	).toThrow(
		'Fair runs in a circle: pay follows loud in when, and loud follows pay in when. Take one of them out'
	);
});

test('the start takes a list of parts, a single reference and a chain', () => {
	expect(() =>
		declare({
			visits: sold,
			makerId: sold,
			pay: sold,
			code: sold,
			price: { while: { pay: ['card', null] } }
		})
	).not.toThrow();
});

test('the start takes a field without an empty value when else names one', () => {
	expect(() =>
		declare({ places: { ...sold, else: 1 }, loud: { ...sold, else: true } })
	).not.toThrow();
});

test('the start refuses an end of a link in when', () => {
	const schema = Schema.Struct({ makerId, otherId: makerId, paid: Schema.Boolean });
	expect(() =>
		Records.Link('Pair', {
			schema,
			between: ['makerId', 'otherId'],
			right: MayPlan,
			when: { otherId: { while: { paid: [true] } } }
		})
	).toThrow(
		'when of Pair has otherId, an end of the link. Take another field of the record itself'
	);
});

test('the start asks for a rule hidden on a field whose deciding field can be hidden', () => {
	const hidden = { hidden: () => true };
	const access = { tickets: hidden };
	expect(() => declare({ price: sold }, { access })).toThrow(
		'when of Fair has price, which depends on tickets, and access can hide tickets. Give price the rule hidden too, because its presence tells tickets'
	);
	expect(() => declare({ price: sold }, { access: { ...access, price: hidden } })).not.toThrow();
});

test('the start asks for the rule hidden on a field of a link too', () => {
	const hidden = { hidden: () => true };
	const declarePair = (access: object) => () =>
		Records.Link('Pair', {
			schema: Schema.Struct({
				makerId,
				otherId: makerId,
				paid: Schema.Boolean,
				fee: Schema.NullOr(Schema.Int)
			}),
			between: ['makerId', 'otherId'],
			right: MayPlan,
			access,
			when: { fee: { while: { paid: [true] } } }
		});
	expect(declarePair({ paid: hidden })).toThrow(
		'when of Pair has fee, which depends on paid, and access can hide paid. Give fee the rule hidden too, because its presence tells paid'
	);
	expect(declarePair({ paid: hidden, fee: hidden })).not.toThrow();
});

describe('a command of its own on an aggregate with when', () => {
	class FairFreed extends Domain.Event('FairFreed', snapshotOf(Fair)) {}
	const freeing = (rejects: readonly unknown[]) => () =>
		declare(
			{ price: sold },
			{
				commands: [
					Domain.Command('FreeFair', {
						middleware: [SignedIn, MayPlan],
						input: { id: Schema.String },
						events: [FairFreed],
						rejects: rejects as never
					})
				],
				decide: { FreeFair: () => Effect.succeed({ tickets: 'free' }) }
			}
		);

	test('needs the rejection RecordUnfit', () => {
		expect(freeing([RecordMissing, RecordArchived])).toThrow('RecordUnfit');
		expect(freeing([RecordMissing, RecordArchived, RecordUnfit])).not.toThrow();
	});
});

test('the start refuses when in a section, and asks for it on the aggregate', () => {
	const from = declare({ price: sold });
	const Sale = { fields: ['price'], otherwise: 'The fair is free.' };
	const listing = (section: object) => () =>
		Records.Resource('Fairs', {
			from,
			right: SignedIn,
			title: 'name',
			sections: { Sale: section } as never
		});
	expect(listing({ ...Sale, when: { tickets: ['sold'] } })).toThrow(
		'Fairs has a section Sale with when. Put when on the aggregate'
	);
	expect(listing(Sale)).not.toThrow();
});
