import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './index.ts';
import { seenPartOf, type AnySighted } from './sight.ts';
import { openOffice, TicketRecord } from './testing/office.ts';
import { guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const right = MayBorrow;
const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
class StageRecord extends Records.Aggregate('Stage', { schema: Named, right }) {}
const stage = Schema.String.pipe(Admin.refersTo(() => StageRecord.schema));

const scene = (fields: Schema.Struct.Fields) =>
	Records.Aggregate('Scene', {
		schema: Schema.Struct({ ...Named.fields, ...fields }) as never,
		right
	} as never);
const scenes = (fields: Schema.Struct.Fields, options: object = {}) =>
	Records.Resource('Scenes', { from: scene(fields), right, title: 'name', ...options } as never);

test('a field listPlace without an order reaches the list, the page and the past of its record', () =>
	Effect.gen(function* () {
		const { ada, here } = yield* openOffice;
		const rows = [{ id: 't1', code: 'a', listPlace: 3, createdAt: 1 }];
		yield* here(TicketRecord.bring(rows, { commandId: 'move' }));
		const made = yield* ada.CreateTicket({ id: 't2', code: 'b', listPlace: 4 });
		const { entries } = yield* ada.TicketPage(
			{
				search: '',
				filters: {},
				sort: { by: 'id', descending: false },
				take: 25,
				after: null
			},
			{ atLeast: made.commits }
		);
		expect(entries.map(({ record }) => record.listPlace)).toEqual([3, 4]);
		const details = yield* ada.TicketDetails({ id: 't2' }, { atLeast: made.commits });
		expect(details?.record.listPlace).toBe(4);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a list that people order gives the record without its place', () => {
	const stored = { id: 's1', name: 'Main', listPlace: 'a0' };
	const sighted = StageRecord as unknown as AnySighted;
	expect(seenPartOf(sighted, {}, stored)).toEqual({ id: 's1', name: 'Main' });
});

describe('the start names the record, the field and the way out', () => {
	test.each(['revision', 'archived', 'createdAt'])('for %s, which each record has', (field) => {
		expect(() => scene({ [field]: Schema.String })).toThrow(
			`Scene keeps the field ${field} itself, so leave it out of the schema or give yours another name`
		);
	});

	test.each(['_tag', 'AND', 'OR', 'NOT', 'constructor'])('for %s in a schema', (field) => {
		expect(() => scene({ [field]: Schema.String })).toThrow(
			`The name ${field} already has a meaning in events, filters or JavaScript, so give the field of Scene another name`
		);
	});

	test('for a name of JavaScript inside a part', () => {
		const Prop = Schema.Struct({ id: Schema.String, toString: Schema.String });
		expect(() => scene({ props: Admin.Parts(Prop, { title: 'id' }) as never })).toThrow(
			'The name toString already has a meaning in events, filters or JavaScript, so give the field of Scene another name'
		);
	});

	test.each(['AND', 'OR', 'NOT'])('for %s in records that the developer makes by hand', (field) => {
		class Hung extends Domain.Event('Hung', { ...Named.fields, [field]: Schema.String }) {}
		class Banner extends Domain.Aggregate('Banner', {
			id: Schema.String,
			state: Schema.Struct({}),
			initial: {},
			events: [Hung],
			evolve: { Hung: () => ({}) }
		}) {}
		expect(() =>
			Records.ByHand({
				aggregate: Banner,
				schema: Schema.Struct({ ...Named.fields, [field]: Schema.String }),
				record: (event) => event as never
			})
		).toThrow(
			`The name ${field} already has a meaning in events, filters or JavaScript, so give the field of Banner another name`
		);
	});
});

describe('a link keeps the names of its events for itself', () => {
	test.each(['record', 'by', 'wasLinked'])('so neither of its two records is named %s', (field) => {
		const schema = Schema.Struct({ stage, [field]: stage });
		expect(() =>
			Records.Link('Tour', { schema, between: ['stage', field], right } as never)
		).toThrow(
			`The name ${field} already has a meaning in the events of a link, so give the field of Tour another name`
		);
	});

	test('and another field of the link may have them', () => {
		const schema = Schema.Struct({ stage, next: stage, by: Schema.String, record: stage });
		expect(() => Records.Link('Tour', { schema, between: ['stage', 'next'], right })).not.toThrow();
	});

	test('and the types refuse them too', () => {
		const schema = Schema.Struct({ stage, by: stage });
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Tour', { schema, between: ['stage', 'by'], right })
		).toThrow('The name by already has a meaning');
	});
});

test('a list of the past of a link needs its own names, and the start names the list', () => {
	const schema = Schema.Struct({ stage, next: stage, $at: Schema.String });
	class TourRecord extends Records.Link('Tour', { schema, between: ['stage', 'next'], right }) {}
	class Tours extends Records.Resource('Tours', { from: TourRecord, right }) {}
	class Stages extends Records.Resource('Stages', {
		from: StageRecord,
		right,
		title: 'name',
		lists: [{ of: () => Tours, through: 'stage' }]
	}) {}
	const resources = Records.all(Stages, Tours);
	class Theatre extends Domain.Model('Theatre', resources) {}
	const started = Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Theatre.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(RecordStore.layerMemory),
			Layer.provideMerge(guardsLive)
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'None'), Effect.scoped);
	return expect(Effect.runPromise(started)).rejects.toThrow('give the field of Tours another name');
});

describe('the address of a list keeps its own names', () => {
	const PARTS = ['search', 'sort', 'page', 'page_size', 'cursor', 'saved_view'];
	const mistake = (field: string) =>
		`The reference ${field} of Scenes has the name of a part of the address, so give the field another name`;

	test.each(PARTS)('so no reference is named %s', (field) => {
		expect(() => scenes({ [field]: stage })).toThrow(mistake(field));
	});

	test('and any other field may have them', () => {
		const fields = Object.fromEntries(PARTS.map((field) => [field, Schema.String]));
		expect(() => scenes({ ...fields, 'copy-of': Schema.String })).not.toThrow();
	});

	test('and a reference is named copy-of only where nobody copies a record', () => {
		const fields = { 'copy-of': stage };
		expect(() => scenes(fields, { copies: true })).toThrow(mistake('copy-of'));
		expect(() => scenes(fields)).not.toThrow();
	});
});
