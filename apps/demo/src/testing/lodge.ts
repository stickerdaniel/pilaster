import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import { carry, holds, MayCreate, MayOpenRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

const PEOPLE = [
	{ id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	{ id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] }
] as const;

const Used = Schema.String.annotate({ admin: { offersUsed: true } });

const Guest = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	city: Used,
	street: Used,
	note: Schema.String
});

class GuestRecord extends Records.Aggregate('Guest', {
	schema: Guest,
	right: MayOpenRooms,
	access: {
		street: {
			hidden: ({ person, values }) => person.role !== 'office' && values.note === 'private'
		}
	}
}) {}

class Guests extends Records.Resource('Guests', {
	from: GuestRecord,
	right: MayOpenRooms,
	title: 'name',
	list: ['name', 'city', 'note'],
	sorts: ['name'],
	editInList: ['city', 'note'],
	imports: MayCreate
}) {}

const resources = Records.all(Guests);
class Lodge extends Domain.Model('Lodge', resources) {}
class LodgeApi extends Domain.Api('LodgeApi', { model: Lodge }) {}
class LodgeAdmin extends Admin.Panel('LodgeAdmin', { serves: LodgeApi, resources: [Guests] }) {}

const lodge = connect(LodgeApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Lodge.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.merge(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openLodge = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write(
		PEOPLE.map((row, index) => ({ id: row.id, row, stream: 'script', seq: index + 1 }))
	);
	const inProcess = besideThePage(LodgeApi, services);
	const client = withRows(
		yield* Effect.provide(
			LodgeApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed('1:script')))
		),
		LodgeApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const choices = Latch.makeUnsafe(true);
	const asked: string[] = [];
	const { Source } = queriesOf(Guests);
	const gated = Layer.effect(
		Source,
		Effect.map(Source, (source) => ({
			...source,
			choices: ((...given) => {
				asked.push(given[1].search);
				return Effect.andThen(Latch.await(choices), source.choices(...given));
			}) as typeof source.choices
		}))
	);
	const sources = lodge.sources(Guests).pipe(Layer.provide(lodge.layer), Layer.provide(asCaller));
	const views = pagesOf(LodgeAdmin, {
		title: 'Lodge',
		fieldTypes,
		sources: gated.pipe(Layer.provideMerge(sources)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Lodge' })
	});
	return { client, views, choices, asked };
});
