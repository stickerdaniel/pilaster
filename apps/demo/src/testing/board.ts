import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayOpenRooms } from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import type { Person } from '../directory.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

const Place = Schema.Struct({
	id: Schema.String.check(Schema.isPattern(/^[a-z]+$/)),
	name: Schema.String,
	secret: Schema.Boolean
});

class PlaceRecord extends Records.Aggregate('Place', {
	schema: Place,
	right: MayOpenRooms,
	sees: ({ role }) => (role === 'office' ? {} : { secret: false })
}) {}

class Places extends Records.Resource('Rooms', {
	from: PlaceRecord,
	right: MayOpenRooms,
	noun: { one: 'place', other: 'places' },
	title: 'name'
}) {}

const Task = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	done: Schema.Boolean,
	note: Schema.String,
	hours: Schema.NullOr(Schema.Int),
	placeId: Schema.NullOr(Schema.String).annotate({
		admin: { relation: () => PlaceRecord.schema }
	})
});

const Wish = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	urgent: Schema.Boolean,
	remark: Schema.String,
	link: Schema.NullOr(Schema.String),
	why: Schema.String,
	stage: Schema.Literals(['open', 'done']).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed('open'))
	),
	code: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => crypto.randomUUID())))
});

const outsideOffice = ({ person }: { readonly person: Pick<Person, 'role'> }) =>
	person.role !== 'office';

class WishRecord extends Records.Aggregate('Wish', {
	schema: Wish,
	right: MayOpenRooms,
	access: {
		urgent: { readOnly: outsideOffice },
		remark: { hidden: outsideOffice },
		why: { readOnly: ({ values }) => values.link === null },
		stage: { hidden: outsideOffice },
		code: { readOnly: outsideOffice }
	}
}) {}

class Wishes extends Records.Resource('Wishes', {
	from: WishRecord,
	right: MayOpenRooms,
	noun: { one: 'wish', other: 'wishes' },
	title: 'title',
	sections: { Remark: ['remark'], Reason: ['link', 'why'] },
	filters: ['archived']
}) {}

class TaskFinished extends Domain.Event('TaskFinished', snapshotOf(Task)) {}
class TaskStuck extends Domain.Rejection('TaskStuck', {
	message: Schema.String,
	task: Schema.Struct({ id: Schema.String, title: Schema.String })
}) {}
class TooLong extends Domain.Rejection('TooLong', {
	limits: Schema.Struct({ hours: Schema.Int })
}) {}
class Misspelled extends Domain.Rejection('Misspelled', {
	errors: Schema.Struct({ title: Schema.Array(Schema.String) })
}) {}

export const refusal: { current: TaskStuck | TooLong | Misspelled } = {
	current: new TooLong({ limits: { hours: 500 } })
};
export const refusals = {
	stuck: new TaskStuck({ message: 'It waits for paint.', task: { id: 'paint', title: 'Paint' } }),
	tooLong: new TooLong({ limits: { hours: 500 } }),
	misspelled: new Misspelled({ errors: { title: ['Two words are wrong.'] } })
};

class FinishTask extends Domain.Command('FinishTask', {
	middleware: [ActingPerson, MayOpenRooms],
	input: { id: Schema.String },
	events: [TaskFinished],
	rejects: [RecordMissing, TaskStuck, TooLong, Misspelled]
}) {}

class TaskReworked extends Domain.Event('TaskReworked', snapshotOf(Task)) {}
class ReworkTask extends Domain.Command('ReworkTask', {
	middleware: [ActingPerson, MayOpenRooms],
	input: { id: Schema.String, title: Schema.String, done: Schema.Boolean, note: Schema.String },
	events: [TaskReworked],
	rejects: [RecordMissing, FieldClosed]
}) {}

class TaskRecord extends Records.Aggregate('Task', {
	schema: Task,
	right: MayOpenRooms,
	access: {
		note: { readOnly: ({ values }) => values.done === true },
		hours: {
			hidden: ({ values }) => values.title?.startsWith('VIP') === true || (values.hours ?? 0) > 20
		}
	},
	commands: [FinishTask, ReworkTask],
	decide: {
		FinishTask: () => refusal.current,
		ReworkTask: (_, { title, done, note }) => ({ title, done, note })
	}
}) {}

const Finish = Admin.Action('Finish', {
	command: FinishTask,
	right: MayOpenRooms,
	on: TaskRecord.schema,
	title: 'Finish',
	submit: 'Finish task',
	given: { id: 'id' },
	refusals: {
		TaskStuck: { text: ({ message }) => message },
		TooLong: { text: ({ limits }) => `At most ${limits.hours} hours.` },
		Misspelled: { text: ({ errors }) => errors.title.join(' ') }
	}
});

const Rework = Admin.Action('Rework', {
	command: ReworkTask,
	right: MayOpenRooms,
	on: TaskRecord.schema,
	title: 'Rework',
	submit: 'Save rework',
	given: { id: 'id' }
});

class Tasks extends Records.Resource('Repairs', {
	from: TaskRecord,
	right: MayOpenRooms,
	noun: { one: 'task', other: 'tasks' },
	title: 'title',
	actions: [Finish, Rework]
}) {}

const Order = Schema.Struct({
	id: Schema.String,
	title: Schema.NullOr(Schema.String),
	code: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => crypto.randomUUID()))),
	express: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => true))),
	gift: Schema.NullOr(Schema.Boolean),
	wrap: Schema.String,
	seal: Schema.String,
	cost: Schema.NullOr(Schema.Int),
	note: Schema.NullOr(Schema.String),
	boxes: Schema.NullOr(Schema.Int)
});

class OrderPacked extends Domain.Event('OrderPacked', snapshotOf(Order)) {}
class PackOrder extends Domain.Command('PackOrder', {
	middleware: [ActingPerson, MayOpenRooms],
	input: {
		id: Schema.String,
		title: Schema.NullOr(Schema.String),
		wrap: Schema.String,
		cost: Schema.optionalKey(Schema.Int),
		boxes: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(3)))
	},
	events: [OrderPacked],
	rejects: [RecordMissing, RecordArchived, FieldClosed]
}) {}

class OrderRecord extends Records.Aggregate('Order', {
	schema: Order,
	right: MayOpenRooms,
	access: {
		title: { hidden: outsideOffice },
		code: { readOnly: ({ values }) => values.code !== '' },
		wrap: { readOnly: ({ values }) => values.gift === false },
		seal: { readOnly: ({ values }) => values.wrap !== '' },
		boxes: { readOnly: ({ values }) => values.express === true && values.wrap === 'Crate' },
		cost: { hidden: outsideOffice },
		note: { readOnly: ({ values }) => (values.cost ?? 0) > 100 }
	},
	commands: [PackOrder],
	decide: { PackOrder: (_, packed) => Struct.omit(packed, ['id']) }
}) {}

const Pack = Admin.Action('Pack', {
	command: PackOrder,
	right: MayOpenRooms,
	on: OrderRecord.schema,
	title: 'Pack',
	submit: 'Pack order',
	given: { id: 'id' }
});

export class Orders extends Records.Resource('Orders', {
	from: OrderRecord,
	right: MayOpenRooms,
	title: 'title',
	sections: { Costs: ['cost'], Packing: ['gift', 'wrap', 'seal', 'boxes'], Remarks: ['note'] },
	actions: [Pack]
}) {}

export const tripChecks = { current: true };

const Trip = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	note: Schema.String,
	from: Schema.Int,
	to: Schema.Int,
	budget: Schema.NullOr(Schema.Int),
	spent: Schema.Int
}).check(
	Schema.makeFilter(
		({ from, to }) =>
			!tripChecks.current || from < to || { path: ['to'], issue: 'A trip ends after it starts.' }
	),
	Schema.makeFilter(
		({ name, note }) => name === '' || name !== note || 'The note says more than the name.'
	),
	Schema.makeFilter(
		({ budget, spent }) =>
			budget === null ||
			spent <= budget || { path: ['spent'], issue: `The budget is ${budget} coins.` }
	)
);

class TripExtended extends Domain.Event('TripExtended', snapshotOf(Trip)) {}
class ExtendTrip extends Domain.Command('ExtendTrip', {
	middleware: [ActingPerson, MayOpenRooms],
	input: { id: Schema.String, days: Schema.Int },
	events: [TripExtended],
	rejects: [RecordMissing, RecordUnfit]
}) {}

class TripShortened extends Domain.Event('TripShortened', snapshotOf(Trip)) {}
class ShortenTrip extends Domain.Command('ShortenTrip', {
	middleware: [ActingPerson, MayOpenRooms],
	input: { id: Schema.String },
	events: [TripShortened],
	rejects: [RecordMissing, RecordUnfit]
}) {}

class TripRecord extends Records.Aggregate('Trip', {
	schema: Trip,
	right: MayOpenRooms,
	access: { budget: { hidden: outsideOffice }, from: { readOnly: outsideOffice } },
	commands: [ExtendTrip, ShortenTrip],
	decide: {
		ExtendTrip: ({ to }, { days }) => ({ to: to + days }),
		ShortenTrip: ({ to }) => ({ to: to - 7 })
	}
}) {}

const Extend = Admin.Action('Extend', {
	command: ExtendTrip,
	right: MayOpenRooms,
	on: TripRecord.schema,
	title: 'Extend',
	submit: 'Extend trip',
	given: { id: 'id' }
});

const Shorten = Admin.Action('Shorten', {
	command: ShortenTrip,
	right: MayOpenRooms,
	on: TripRecord.schema,
	title: 'Shorten',
	submit: 'Shorten trip',
	given: { id: 'id' }
});

class Trips extends Records.Resource('Trips', {
	from: TripRecord,
	right: MayOpenRooms,
	title: 'name',
	actions: [Extend, Shorten]
}) {}

const Languages = Admin.Languages({ en: 'English', de: 'German', fr: 'French' });
const Heading = Schema.String.check(Schema.isMaxLength(40));

const Exhibit = Schema.Struct({
	id: Schema.String,
	title: Languages.text(Heading, { de: Heading.check(Schema.isNonEmpty()) }),
	pieces: Schema.Int,
	teaser: Languages.text(
		Schema.String.check(Schema.isMaxLength(160)).annotate({ admin: { kind: 'longText' } })
	),
	guide: Languages.text(
		Schema.String.check(Schema.isMaxLength(600)).annotate({ admin: { kind: 'markdown' } })
	)
}).check(
	Schema.makeFilter(
		({ title }) =>
			title.fr === '' ||
			title.fr !== title.de || { path: ['title', 'fr'], issue: 'This is the German title.' }
	)
);

class ExhibitLent extends Domain.Event('ExhibitLent', snapshotOf(Exhibit)) {}
class LendExhibit extends Domain.Command('LendExhibit', {
	middleware: [ActingPerson, MayOpenRooms],
	input: {
		id: Schema.String,
		pieces: Schema.Int,
		...Struct.pick(Admin.changesOf(Exhibit.fields), ['teaser'])
	},
	events: [ExhibitLent],
	rejects: [RecordMissing, RecordUnfit, FieldClosed]
}) {}

class ExhibitRecord extends Records.Aggregate('Exhibit', {
	schema: Exhibit,
	right: MayOpenRooms,
	access: { teaser: { readOnly: outsideOffice } },
	commands: [LendExhibit],
	decide: { LendExhibit: (_, { pieces, teaser }) => ({ pieces, ...(teaser && { teaser }) }) }
}) {}

const Lend = Admin.Action('Lend', {
	command: LendExhibit,
	right: MayOpenRooms,
	on: ExhibitRecord.schema,
	title: 'Lend',
	submit: 'Lend exhibit',
	given: { id: 'id' },
	suggests: {
		teaser: ({ pieces }) =>
			pieces === undefined
				? undefined
				: { en: `We show ${pieces} of them.`, fr: `Nous en montrons ${pieces}.` }
	}
});

const Slip = Admin.Action('Slip', {
	command: LendExhibit,
	right: MayOpenRooms,
	on: ExhibitRecord.schema,
	title: 'Loan slip',
	submit: 'Write slip',
	shape: 'page',
	given: { id: 'id' },
	answer: () => ({ values: { Number: 'NW-0417' } })
});

class Exhibits extends Records.Resource('Exhibits', {
	from: ExhibitRecord,
	right: MayOpenRooms,
	title: 'title',
	list: ['title', 'teaser', 'pieces'],
	search: ['title', 'teaser', 'guide'],
	sorts: ['title', 'pieces'],
	sections: { Teaser: ['teaser'], Guide: ['guide'] },
	actions: [Lend, Slip]
}) {}

const Loan = Schema.Struct({
	id: Schema.String,
	museum: Schema.String,
	due: Schema.NullOr(Schema.Int).annotate({ title: 'Due back', admin: { kind: 'dateTime' } }),
	exhibitId: Schema.NullOr(Schema.String).annotate({
		admin: { relation: () => ExhibitRecord.schema }
	}),
	insurance: Schema.NullOr(Admin.Choice({ ours: 'Ours', theirs: 'Theirs' })).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	)
});

class LoanRecord extends Records.Aggregate('Loan', { schema: Loan, right: MayOpenRooms }) {}

class Loans extends Records.Resource('Loans', {
	from: LoanRecord,
	right: MayOpenRooms,
	title: 'museum',
	list: ['museum', 'due', 'exhibitId'],
	filters: ['due', 'insurance', 'exhibitId']
}) {}

const Stand = Schema.Struct({
	id: Schema.String,
	name: Languages.text(Heading),
	slug: Admin.Slug({ from: 'name' }),
	page: Schema.NullOr(Admin.Url()),
	contact: Admin.Email(),
	country: Admin.Country(),
	fee: Admin.Money('JPY'),
	layout: Languages.text(Admin.Code({ language: 'json' }))
});

class StandMoved extends Domain.Event('StandMoved', snapshotOf(Stand)) {}
class MoveStand extends Domain.Command('MoveStand', {
	middleware: [ActingPerson, MayOpenRooms],
	input: { id: Schema.String, ...Struct.omit(Admin.changesOf(Stand.fields), ['id', 'name']) },
	events: [StandMoved],
	rejects: [RecordMissing, RecordUnfit, FieldClosed]
}) {}

class StandRecord extends Records.Aggregate('Stand', {
	schema: Stand,
	right: MayOpenRooms,
	access: { contact: { readOnly: outsideOffice }, fee: { hidden: outsideOffice } },
	commands: [MoveStand],
	decide: { MoveStand: (_, moved) => Struct.omit(moved, ['id']) }
}) {}

const Move = Admin.Action('Move', {
	command: MoveStand,
	right: MayOpenRooms,
	on: StandRecord.schema,
	title: 'Move',
	submit: 'Move stand',
	given: { id: 'id' }
});

class Stands extends Records.Resource('Stands', {
	from: StandRecord,
	right: MayOpenRooms,
	title: 'name',
	filters: ['country'],
	sorts: ['name'],
	actions: [Move]
}) {}

const Parcel = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	fragile: Schema.Boolean,
	oversized: Schema.Boolean,
	insured: Schema.Boolean,
	signed: Schema.Boolean
});

class ParcelRecord extends Records.Aggregate('Parcel', {
	schema: Parcel,
	right: MayOpenRooms,
	access: { insured: { hidden: outsideOffice }, signed: { hidden: outsideOffice } }
}) {}

class Parcels extends Records.Resource('Parcels', {
	from: ParcelRecord,
	right: MayOpenRooms,
	title: 'name',
	filters: ['name', 'fragile', 'oversized', 'insured', 'signed'],
	filterGroups: { Delivery: ['fragile', 'oversized', 'insured'], Cover: ['signed'] }
}) {}

class DueInTheNight extends Admin.Metric('DueInTheNight', {
	of: Loans,
	filters: { due: [{ from: '2026-03-29', to: '2026-03-29' }] }
}) {}
class Returns extends Admin.Dashboard('Returns', {
	metrics: [DueInTheNight],
	startsWith: 'last 30 days'
}) {}

class Board extends Domain.Model('Board', {
	aggregates: [
		TaskRecord,
		PlaceRecord,
		WishRecord,
		OrderRecord,
		TripRecord,
		ExhibitRecord,
		LoanRecord,
		StandRecord,
		ParcelRecord
	],
	decisions: [
		...TaskRecord.decisions,
		...PlaceRecord.decisions,
		...WishRecord.decisions,
		...OrderRecord.decisions,
		...TripRecord.decisions,
		...ExhibitRecord.decisions,
		...LoanRecord.decisions,
		...StandRecord.decisions,
		...ParcelRecord.decisions
	],
	views: [
		...Tasks.views,
		...Places.views,
		...Wishes.views,
		...Orders.views,
		...Trips.views,
		...Exhibits.views,
		...Loans.views,
		...Stands.views,
		...Parcels.views
	],
	projections: [
		Tasks.projection,
		Places.projection,
		Wishes.projection,
		Orders.projection,
		Trips.projection,
		Exhibits.projection,
		Loans.projection,
		Stands.projection,
		Parcels.projection
	],
	queries: [
		...Tasks.queries,
		...Places.queries,
		...Wishes.queries,
		...Orders.queries,
		...Trips.queries,
		...Exhibits.queries,
		...Loans.queries,
		...Stands.queries,
		...Parcels.queries
	]
}) {}
class BoardApi extends Domain.Api('BoardApi', { model: Board }) {}
class BoardAdmin extends Admin.Panel('BoardAdmin', {
	serves: BoardApi,
	resources: [Tasks, Places, Wishes, Orders, Trips, Exhibits, Loans, Stands, Parcels],
	dashboards: [Returns]
}) {}

const board = connect(BoardApi);

const { guards } = Records.all(
	Tasks,
	Places,
	Wishes,
	Orders,
	Trips,
	Exhibits,
	Loans,
	Stands,
	Parcels
);

const server = guards.pipe(
	Layer.provideMerge(
		Board.layer(
			Layer.mergeAll(
				Tasks.layer,
				Places.layer,
				Wishes.layer,
				Orders.layer,
				Trips.layer,
				Exhibits.layer,
				Loans.layer,
				Stands.layer,
				Parcels.layer
			)
		)
	),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

const LOGO =
	'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="4" fill="teal"/></svg>';

export const OFFICE = '1';
export const GUEST = '10';

export const buildBoard = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	const office = { id: OFFICE, name: 'Arlo Ashdown', role: 'office', teamIds: [] } as const;
	const guest = { id: GUEST, name: 'Bea Birch', role: 'reception', teamIds: [] } as const;
	yield* persons.write(
		[office, guest].map((row) => ({ id: row.id, row, stream: 'script', seq: 1 }))
	);
	const inProcess = besideThePage(BoardApi, services);
	const client = withRows(
		yield* Effect.provide(
			BoardApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${OFFICE}:script`)))
		),
		BoardApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	let isCut = false;
	const sent: string[] = [];
	const views = pagesOf(BoardAdmin, {
		title: 'Board',
		logo: LOGO,
		fieldTypes,
		sources: Layer.mergeAll(
			Layer.effect(
				queriesOf(Tasks).Source,
				Effect.map(board.source(Tasks), (source) => ({
					...Struct.omit(source, ['watch', 'listAt']),
					get: (id: string) =>
						Effect.suspend(() =>
							isCut ? Effect.fail({ _tag: 'Unknown' as const }) : source.get(id)
						)
				}))
			),
			board.sources(Places, Wishes, Orders, Exhibits, Loans, Stands, Parcels),
			Layer.effect(
				queriesOf(Trips).Source,
				Effect.map(board.source(Trips), (source): Admin.Source<typeof Trips> => ({
					...source,
					run: (action, input, options) =>
						Effect.suspend(() => {
							sent.push(action.actionName);
							return source.run(action, input, options);
						})
				}))
			)
		).pipe(Layer.provide(board.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({
			name,
			detail: 'Museum',
			links: [
				{ title: 'Exhibits', href: '/exhibits' },
				{ title: 'Museum shop', href: 'https://shop.example/' }
			]
		}),
		footer: 'Board 2.3'
	});
	return {
		client,
		sent,
		cutReads: Effect.sync(() => {
			isCut = true;
		}),
		views
	};
});
