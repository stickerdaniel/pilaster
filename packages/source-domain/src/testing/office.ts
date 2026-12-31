import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Admin from '#repo/core/internal';
import { FileWriter, folderOf, layerFolder } from '../files/index.ts';
import { RecordStore } from '../index.ts';
import { carry, guardsLive, MayBorrow, MaySeeShelves, Records, type PersonId } from './workshop.ts';

const Contract = Admin.Attachment({ accept: ['application/pdf'], most: '1 MB' });
const Customer = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty({ message: 'Enter a name.' })),
	limit: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
	discount: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
	contactId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => ContactRecord.schema))),
	contract: Schema.NullOr(Contract),
	photo: Schema.NullOr(Admin.Picture({ most: '1 MB' }))
}).check(
	Schema.makeFilter(({ name, discount, limit }) => {
		if (name === 'Broken') throw new Error('This check has a mistake');
		return discount <= limit || { path: ['discount'], issue: 'A discount stays below the limit.' };
	})
);
const Contact = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	customerId: Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => CustomerRecord.schema)),
	knows: Schema.Array(
		Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => ContactRecord.schema))
	).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
});
const Step = Schema.Struct({ id: Schema.String, name: Schema.String });
const Ticket = Schema.Struct({
	id: Schema.String,
	code: Schema.String.pipe(
		Schema.withDecodingDefaultKey(Effect.sync(() => crypto.randomUUID().slice(0, 8)))
	),
	listPlace: Schema.NullOr(Schema.Int)
});

const right = MaySeeShelves;
export class ContactRecord extends Records.Aggregate('Contact', {
	schema: Contact,
	right,
	archives: false,
	restores: false
}) {}
export class CustomerRecord extends Records.Aggregate('Customer', {
	schema: Customer,
	right,
	deletes: MaySeeShelves,
	sees: ({ role }) => (role === 'staff' ? {} : { limit: 0 })
}) {}
export class StepRecord extends Records.Aggregate('Step', { schema: Step, right, ordered: true }) {}
export class TicketRecord extends Records.Aggregate('Ticket', { schema: Ticket, right }) {}

class Customers extends Records.Resource('Customers', {
	from: CustomerRecord,
	right: MayBorrow,
	title: 'name',
	sorts: ['id']
}) {}
class Contacts extends Records.Resource('Contacts', {
	from: ContactRecord,
	right: MayBorrow,
	title: 'name',
	sorts: ['id']
}) {}
class Steps extends Records.Resource('Steps', {
	from: StepRecord,
	right: MayBorrow,
	title: 'name'
}) {}
class Tickets extends Records.Resource('Tickets', {
	from: TicketRecord,
	right: MayBorrow,
	title: 'code'
}) {}
const resources = Records.all(Customers, Contacts, Steps, Tickets);
class Office extends Domain.Model('Office', resources) {}
export class OfficeApi extends Domain.Api('OfficeApi', { model: Office }) {}

const live = resources.guards.pipe(
	Layer.provideMerge(Office.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(RecordStore.layerMemory),
	Layer.provideMerge(guardsLive)
);
const folder = Effect.acquireRelease(
	Effect.promise(() => mkdtemp(join(tmpdir(), 'office-'))),
	(path) => Effect.promise(() => rm(path, { recursive: true, force: true }))
);

export const openOffice = Effect.gen(function* () {
	const files = layerFolder({ folder: yield* folder }).pipe(Layer.provide(NodeServices.layer));
	const context = yield* Layer.build(live.pipe(Layer.provideMerge(files))).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const as = (person: PersonId) => here(Effect.provide(OfficeApi.clientInProcess, carry(person)));
	const ada = yield* as('ada');
	const put = (id: string, name: string, type: string, size: number) => {
		const key = `${folderOf('Customer', id)}/${name}`;
		const content = Stream.make(new Uint8Array(size));
		return here(
			Effect.as(
				Effect.flatMap(FileWriter, (files) => files.write({ key, type, content })),
				{ key, name, type, size }
			)
		);
	};
	const LISTING = {
		search: '',
		sort: { by: 'id', descending: false },
		take: 100,
		after: null
	} as const;
	const settled = <A, E>(wanted: Effect.Effect<A, E>, isThere: (found: A) => boolean) =>
		wanted.pipe(
			Effect.repeat({ until: isThere, schedule: Schedule.spaced('20 millis') }),
			Effect.timeout('20 seconds')
		);
	const customers = Effect.map(
		ada.CustomerPage({ ...LISTING, filters: { archived: [true, false] } }),
		({ entries }) => entries.map(({ record }) => record)
	);
	const contacts = Effect.map(ada.ContactPage({ ...LISTING, filters: {} }), ({ entries }) =>
		entries.map(({ record }) => record)
	);
	const steps = Effect.map(
		ada.StepPage({ ...LISTING, sort: { by: 'listPlace', descending: false }, filters: {} }),
		({ entries }) => entries.map(({ record }) => record.id)
	);
	return { ada, as, here, put, settled, customers, contacts, steps };
});
