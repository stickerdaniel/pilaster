import * as Domain from '@alchemy.run/domain';
import type { Key as DecisionKey } from '@alchemy.run/domain/Decision';
import type * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { expect, expectTypeOf, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { recordsOf } from './index.ts';
import { Asker, holds, MayBorrow, SignedIn } from './testing/workshop.ts';

const Records = recordsOf({ session: SignedIn, person: Asker, holds });
const Shelf = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	width: Schema.NullOr(Schema.Int),
	wood: Schema.Literals(['oak', 'pine'])
});
class ShelfRecord extends Records.Aggregate('Shelf', { schema: Shelf, right: MayBorrow }) {}
class Shelves extends Records.Resource('Shelves', {
	from: ShelfRecord,
	right: MayBorrow,
	title: 'name'
}) {}
const toShelf = Schema.String.pipe(Admin.refersTo(() => ShelfRecord.schema));
const Standing = Schema.Struct({ left: toShelf, right: toShelf });
class StandingRecord extends Records.Link('Standing', {
	schema: Standing,
	between: ['left', 'right'],
	right: MayBorrow
}) {}
class Standings extends Records.Resource('Standings', { from: StandingRecord, right: MayBorrow }) {}
const resources = Records.all(Shelves, Standings);
class Hall extends Domain.Model('Hall', resources) {}
class HallApi extends Domain.Api('HallApi', { model: Hall }) {}

const oak = { id: 'a', name: 'Left', wood: 'oak' } as const;
type Client = Effect.Success<ReturnType<typeof HallApi.clientHttp>>;
type Failures<Call extends (...given: never[]) => Effect.Effect<unknown, unknown, unknown>> =
	Extract<Effect.Error<ReturnType<Call>>, { readonly _tag: string }>['_tag'];

test('a generated command takes the fields of its record alone', () => {
	const made = new ShelfRecord.Create({ ...oak, width: 80 });
	expect(made).toMatchObject({ _tag: 'CreateShelf', ...oak, width: 80 });
	expectTypeOf(made.wood).toEqualTypeOf<'oak' | 'pine'>();
	expectTypeOf(made.width).toEqualTypeOf<number | null | undefined>();
	expectTypeOf(made._tag).toEqualTypeOf<'CreateShelf'>();
	expectTypeOf(ShelfRecord.Create.make(oak).wood).toEqualTypeOf(made.wood);
	expectTypeOf(ShelfRecord.Create.fields.name).toEqualTypeOf<typeof Schema.String>();
	expectTypeOf(Schema.decodeUnknownSync(ShelfRecord.Create)(made).name).toBeString();
	// @ts-expect-error A shelf is made of oak or pine
	expect(() => new ShelfRecord.Create({ ...oak, wood: 'steel' })).toThrow();
	// @ts-expect-error A shelf has a name
	expect(() => ShelfRecord.Create.make({ id: 'a', wood: 'oak' })).toThrow();
	// @ts-expect-error A shelf has no depth
	expect(new ShelfRecord.Create({ ...oak, depth: 3 })).not.toHaveProperty('depth');
});

test('a generated event holds the record and the person', () => {
	type Event = InstanceType<typeof ShelfRecord.Created>;
	expectTypeOf<Event['record']['wood']>().toEqualTypeOf<'oak' | 'pine'>();
	expectTypeOf<Event['record']['revision']>().toBeNumber();
	expectTypeOf<Event['by']>().toEqualTypeOf<{ readonly id: string; readonly name: string }>();
	expectTypeOf<Event['_tag']>().toEqualTypeOf<'ShelfCreated'>();
});

test('a model offers what its resources bring', () => {
	const names = resources.aggregates.map(({ aggregateName }) => aggregateName);
	expect(names).toEqual(expect.arrayContaining(['Shelf', 'StandingEnd']));
	type Names<Each> = Each extends { readonly aggregateName: infer Name } ? Name : never;
	expectTypeOf<'Shelf' | 'StandingEnd'>().toExtend<Names<(typeof resources.aggregates)[number]>>();
	expectTypeOf<'ShelfLog' | 'StandingLog'>().toExtend<(typeof Hall.views)[number]['viewName']>();
	type Provided = Layer.Success<ReturnType<typeof Hall.layer>>;
	expectTypeOf<(typeof resources.decisions)[0]['Identifier']>().toExtend<Provided>();
	expectTypeOf<DecisionKey<'CreateShelf'>>().toExtend<Provided>();
});

test('the client of an Api names the inputs, the answer and each refusal', () => {
	expect(HallApi.commands.map(({ tag }) => tag)).toEqual(
		expect.arrayContaining(['CreateShelf', 'UpdateShelf', 'ArchiveShelf'])
	);
	type Change = Parameters<Client['UpdateShelf']>[0];
	expectTypeOf<Change['changes']['wood']>().toEqualTypeOf<'oak' | 'pine' | undefined>();
	expectTypeOf<Change['revision']>().toBeNumber();
	expectTypeOf<Parameters<Client['CreateShelf']>[0]['name']>().toBeString();
	// @ts-expect-error Nobody can set the revision of a new record
	expectTypeOf<Parameters<Client['CreateShelf']>[0]['revision']>();
	expectTypeOf<
		Effect.Success<ReturnType<Client['UpdateShelf']>>['reply']['changed']
	>().toEqualTypeOf<readonly string[] | undefined>();
	expectTypeOf<Failures<Client['ArchiveShelf']>>().toEqualTypeOf<
		| 'RecordMissing'
		| 'RecordArchived'
		| 'ConsistencyTimeout'
		| 'CommandIdReused'
		| 'RpcClientError'
		| Extract<
				(typeof SignedIn)['error']['Type'] | (typeof MayBorrow)['error']['Type'],
				{ readonly _tag: string }
		  >['_tag']
	>();
});
