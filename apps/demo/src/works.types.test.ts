import { beforeAll, expect, test } from 'vitest';
import { compile } from './testing/compile.ts';

const HEAD = `import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import type { FileWriter } from '#repo/source-domain/files';
import { MayChangeRooms, MayOpenRooms } from './acting.ts';
import { Records } from './records.ts';
const Shelf = Schema.Struct({ id: Schema.String, stock: Schema.Int, cost: Schema.Int });
class ShelfRecord extends Records.Aggregate('Shelf', {
	schema: Shelf,
	right: MayChangeRooms,
	access: {
		stock: { readOnly: ({ values }) => (values.stock ?? 0) > 3 },
		cost: { hidden: ({ person }) => person.id === 'gil' }
	}
}) {}
const StockText = Records.Work('StockText', { right: MayOpenRooms, input: { of: Schema.Int } });
const StockFile = Records.Work('StockFile', { right: MayOpenRooms, gives: 'file' });
class Shelves extends Records.Resource('Shelves', {
	from: ShelfRecord,
	right: MayOpenRooms,
	title: 'id',
	filters: ['stock'],
	actions: [StockText, StockFile]
}) {}
const all = Records.all(Shelves);
class Shop extends Domain.Model('Shop', all) {}
type Needs = Layer.Services<ReturnType<typeof built>>;
const built = () => Shop.layer(all.layer);
type Has<Part> = [Part] extends [Needs] ? true : false;
`;

const SOURCES = {
	sound: `${HEAD}
export const stock = StockText.toLayer(
	Effect.succeed(({ of }, run) =>
		Stream.runFold(
			run.rows(Shelves, { stock: [{ from: of }] }),
			() => 0,
			(sum, { stock, cost }) => sum + stock + (cost ?? 0)
		).pipe(Effect.map(String))
	)
);
export const text: Has<Layer.Success<typeof stock>> = true;
export const file: Has<FileWriter> = true;
`,
	hidden: `${HEAD}
export const stock = StockText.toLayer(
	Effect.succeed((_, run) =>
		Stream.runFold(run.rows(Shelves), () => 0, (sum, { cost }) => sum + cost).pipe(
			Effect.map(String)
		)
	)
);
`,
	sometimesHidden: `${HEAD}
const [hidden, locked] = [{ hidden: () => true }, { readOnly: () => true }];
class BoxRecord extends Records.Aggregate('Box', {
	schema: Shelf,
	right: MayChangeRooms,
	access: { cost: Math.random() > 0.5 ? hidden : locked }
}) {}
class Boxes extends Records.Resource('Boxes', { from: BoxRecord, right: MayOpenRooms, title: 'id' }) {}
export const stock = StockText.toLayer(
	Effect.succeed((_, run) =>
		Stream.runFold(run.rows(Boxes), () => 0, (sum, { cost }) => sum + cost).pipe(Effect.map(String))
	)
);
`,
	unknownFilter: `${HEAD}
export const rows = StockText.toLayer(
	Effect.succeed((_, run) => Effect.as(Stream.runDrain(run.rows(Shelves, { cost: [1] })), ''))
);
`,
	noFile: `${HEAD}
export const file = StockFile.toLayer(Effect.succeed(() => Effect.succeed('a text')));
`,
	ownId: `${HEAD}
export const Named = Records.Work('Named', { right: MayOpenRooms, input: { id: Schema.String } });
`,
	aggregate: `${HEAD}
export const stock: 'stock' extends keyof typeof ShelfRecord.schema.Type ? true : false = true;
export const strayRule = Records.Aggregate('Stray', {
	schema: Shelf,
	right: MayChangeRooms,
	access: { color: { hidden: () => true } }
});
`
};

let found: ReturnType<typeof compile>;
beforeAll(() => {
	found = compile(SOURCES);
}, 120_000);
const said = (name: keyof typeof SOURCES) =>
	(found.get(name) ?? []).map(({ message }) => message).join('\n');

test('a work reads its rows with their fields, and the model asks for its layer and a storage', () => {
	expect(said('sound')).toBe('');
});

test('a sum over a field that may be hidden is refused', () => {
	for (const name of ['hidden', 'sometimesHidden'] as const)
		expect(said(name)).toContain("'cost' is possibly 'undefined'");
});

test('a filter that the list does not offer, a text in place of a file and an input named id are refused', () => {
	expect(said('unknownFilter')).toContain("'cost' does not exist");
	expect(said('noFile')).toContain("'string' is not assignable to type 'MadeFile'");
	expect(said('ownId')).toContain('is not assignable to type');
});

test('the rules of an aggregate still name fields of its schema alone', () => {
	expect(said('aggregate')).toContain('color');
});
