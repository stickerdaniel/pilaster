import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { carry, CurrentPerson, holds, MayCreate } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

export const OFFICE = '1';
export const KEEPER = '10';
const PEOPLE = [
	{ id: OFFICE, name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	{ id: KEEPER, name: 'Bea Birch', role: 'reception', teamIds: [] }
] as const;

interface Cat {
	readonly tame: boolean;
	readonly kind: 'tom' | 'queen';
}
type Closing = Admin.Rule<{ readonly role: string }, Cat>;
export const rules: {
	name?: Closing;
	note?: Closing;
	tame?: Closing;
	kind?: Closing;
	catId?: Closing;
} = {};
export const fromKeeper = ({ person }: { readonly person: { readonly role: string } }) =>
	person.role === 'reception';

const Filled = Schema.String.check(Schema.isNonEmpty());
const Owner = Schema.Struct({ id: Schema.String, name: Filled });
class OwnerRecord extends Records.Aggregate('Owner', { schema: Owner, right: MayCreate }) {}
class Owners extends Records.Resource('Owners', {
	from: OwnerRecord,
	right: MayCreate,
	title: 'name'
}) {}

const Cat = Schema.Struct({
	id: Schema.String,
	name: Filled,
	chip: Schema.NullOr(Schema.String),
	note: Schema.NullOr(Schema.String),
	tame: Schema.Boolean,
	kind: Schema.Literals(['tom', 'queen']),
	ownerId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => OwnerRecord.schema)))
});
class CatRecord extends Records.Aggregate('Cat', {
	schema: Cat,
	right: MayCreate,
	unique: ['chip', ['name', 'ownerId']],
	access: {
		get name() {
			return rules.name;
		},
		get note() {
			return rules.note;
		},
		get tame() {
			return rules.tame;
		},
		get kind() {
			return rules.kind;
		}
	}
}) {}
class Cats extends Records.Resource('Cats', {
	from: CatRecord,
	right: MayCreate,
	title: 'name',
	copies: true,
	imports: MayCreate
}) {}

const aTime = { admin: { kind: 'dateTime' } } as const;
const Visit = Schema.Struct({
	id: Schema.String,
	catId: Schema.String.pipe(Admin.refersTo(() => CatRecord.schema)),
	start: Schema.Int.annotate(aTime),
	end: Schema.Int.annotate(aTime)
});
class VisitRecord extends Records.Aggregate('Visit', {
	schema: Visit,
	right: MayCreate,
	access: {
		get catId() {
			return rules.catId as Admin.Rule<{ readonly role: string }, object> | undefined;
		}
	}
}) {}
class Visits extends Records.Resource('Visits', {
	from: VisitRecord,
	right: MayCreate,
	title: 'catId',
	calendar: { start: 'start', end: 'end' }
}) {}

const resources = Records.all(Cats, Owners, Visits);
class Cattery extends Domain.Model('Cattery', resources) {}
class CatteryApi extends Domain.Api('CatteryApi', { model: Cattery }) {}
class CatteryAdmin extends Admin.Panel('CatteryAdmin', {
	serves: CatteryApi,
	resources: [Cats, Owners, Visits]
}) {}

const cattery = connect(CatteryApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Cattery.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.merge(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openCattery = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write(
		PEOPLE.map((row, index) => ({ id: row.id, row, stream: 'script', seq: index + 1 }))
	);
	const inProcess = besideThePage(CatteryApi, services);
	const client = withRows(
		yield* Effect.provide(
			CatteryApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${OFFICE}:script`)))
		),
		CatteryApi,
		services
	);
	yield* client.CreateOwner({ id: 'emil', name: 'Emil Diehl' });
	yield* client.CreateOwner({ id: 'finn', name: 'Finn Maurer' });
	yield* client.CreateCat({
		id: 'c1',
		name: 'Misty',
		chip: 'A-1',
		tame: true,
		kind: 'queen',
		ownerId: 'emil'
	});
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(CatteryAdmin, {
		title: 'Cattery',
		fieldTypes,
		sources: cattery
			.sources(Cats, Owners, Visits)
			.pipe(Layer.provide(cattery.layer), Layer.provide(asCaller)),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: 'Cattery' })
	});
	return { client, views };
});
