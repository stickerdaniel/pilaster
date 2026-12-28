import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core';
import {
	connect,
	FileRefused,
	RecordArchived,
	RecordMissing,
	snapshotOf
} from '#repo/source-domain';
import { ActingPerson, MayChangeRooms, MayOpenRooms } from './acting.ts';
import { Records } from './records.ts';
import { compile } from './testing/compile.ts';

const Manual = Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '20 MB' }));
const Machine = Schema.Struct({ id: Schema.String, name: Schema.String, manual: Manual });
const plain = { schema: Machine, right: MayOpenRooms };

class MachineRecord extends Records.Aggregate('Machine', plain) {}
const shown = { from: MachineRecord, right: MayOpenRooms, title: 'name' } as const;
class Machines extends Records.Resource('Machines', shown) {}
const resources = Records.all(Machines);

test('nobody has to name the commands for files in a panel', () => {
	class Hall extends Domain.Model('Hall', resources) {}
	class HallApi extends Domain.Api('HallApi', { model: Hall }) {}
	expect(() => Admin.Panel('Hall', { serves: HallApi, resources: [Machines] })).not.toThrow();
	expect(() => connect(HallApi)).not.toThrow();
});

test('a model without the policy that removes files is refused', () => {
	const policies = resources.policies.filter(({ policyName }) => policyName !== 'MachineFiles');
	class Hall extends Domain.Model('Hall', { ...resources, policies } as never) {}
	class HallApi extends Domain.Api('HallApi', { model: Hall }) {}
	expect(() => connect(HallApi)).toThrow('The model of HallApi lacks MachineFiles');
});

test('a model that takes the parts of its aggregates alone needs nothing for runs', () => {
	class Hall extends Domain.Model('Hall', {
		aggregates: [MachineRecord],
		decisions: MachineRecord.decisions,
		policies: resources.policies.filter(({ policyName }) => policyName === 'MachineFiles')
	} as never) {}
	class HallApi extends Domain.Api('HallApi', { model: Hall }) {}
	expect(() => connect(HallApi)).not.toThrow();
});

const handing = (rejects: readonly Schema.Constraint[], input: Schema.Struct.Fields) => () => {
	class MachineHanded extends Domain.Event('MachineHanded', snapshotOf(Machine)) {}
	class HandMachine extends Domain.Command('HandMachine', {
		middleware: [ActingPerson, MayChangeRooms],
		input: { id: Schema.String, ...input },
		events: [MachineHanded],
		rejects: [RecordMissing, RecordArchived, ...rejects]
	} as never) {}
	return Records.Aggregate('Machine', {
		...plain,
		commands: [HandMachine],
		decide: { HandMachine: () => ({}) }
	} as never);
};

test.each([
	['the field itself', { manual: Manual }],
	['an input of another name', { paper: Manual }],
	['an input inside another', { given: Schema.Struct({ paper: Manual }) }],
	['a list', { papers: Schema.Array(Schema.Struct({ paper: Manual })) }]
])('an own command that takes a file in %s needs the rejection for it', (_, input) => {
	expect(handing([], input)).toThrow('needs the rejection FileRefused');
	expect(handing([FileRefused], input)).not.toThrow();
});

test('a file is no title, and nobody sorts by it', () => {
	const declared = (options: object) => () =>
		Records.Resource('Machines', { ...shown, ...options } as never);
	const message = 'names or sorts its records by manual, and this field holds a file';
	expect(declared({ title: 'manual' })).toThrow(message);
	expect(declared({ sorts: ['manual'] })).toThrow(message);
});

test('an aggregate by hand keeps no list of its files, so it holds none', () => {
	const byHand = () =>
		Records.Resource('Machines', {
			...shown,
			from: Records.ByHand({
				aggregate: MachineRecord,
				schema: Machine,
				record: ({ record }: { readonly record: unknown }) => record
			} as never)
		} as never);
	expect(byHand).toThrow('holds a file, and an aggregate by hand keeps no list of its files');
});

const HEAD = `import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { RecordStore } from '#repo/source-domain';
import { MayOpenRooms } from './acting.ts';
import { GuardsLive, Sessions } from './acting-live.ts';
import { FilesLive } from './files.ts';
import { Records } from './records.ts';
import { Tables } from './tables.ts';
`;
const TYPE = "Admin.Attachment({ most: '5 MB' })";
const WITHOUT = '';
const WITH = '			Layer.provide(FilesLive),\n';
const starting = (field: string, files: string) => `${HEAD}
class ThingRecord extends Records.Aggregate('Thing', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String, held: ${field} }),
	right: MayOpenRooms
}) {}
class Things extends Records.Resource('Things', {
	from: ThingRecord, right: MayOpenRooms, title: 'name'
}) {}
const resources = Records.all(Things);
class Shop extends Domain.Model('Shop', resources) {}
export const started: Effect.Effect<never, unknown> = Layer.launch(
	Shop.layer(resources.layer).pipe(
		Layer.provide(Domain.InMemory),
${files}		Layer.provide(GuardsLive),
		Layer.provide(Layer.mergeAll(Tables.layer, Sessions.layer)),
		Layer.provide(RecordStore.layerMemory)
	)
);
`;
const CASES = {
	noFile: starting('Schema.String', WITHOUT),
	aFile: starting(`Schema.NullOr(${TYPE})`, WITH),
	aFileAlone: starting(TYPE, WITHOUT),
	aFileOrNull: starting(`Schema.NullOr(${TYPE})`, WITHOUT),
	aFileWithDefault: starting(
		`Schema.NullOr(${TYPE}).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)))`,
		WITHOUT
	),
	aFileInAPart: starting(
		`Admin.Parts(Schema.Struct({ id: Schema.String, name: Schema.String, file: Schema.NullOr(${TYPE}) }), { title: 'name' })`,
		WITHOUT
	)
};

describe('the types', () => {
	let told: ReturnType<typeof compile>;
	beforeAll(() => {
		told = compile(CASES);
	}, 120_000);
	const messagesOf = (name: string) => (told.get(name) ?? []).map(({ message }) => message);

	test.each(['noFile', 'aFile'])('start a server: %s', (name) => {
		expect(messagesOf(name)).toEqual([]);
	});

	test.each(['aFileAlone', 'aFileOrNull', 'aFileWithDefault', 'aFileInAPart'])(
		'ask for the storage before a server starts: %s',
		(name) => {
			expect(messagesOf(name).join()).toContain("'FileStore' is not assignable");
		}
	);
});
