import { beforeAll, expect, test } from 'vitest';
import { compile } from './testing/compile.ts';

const HEAD = `
import * as Domain from '@alchemy.run/domain';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { controlOf, fieldTypes, TextSkeleton, type FieldType } from '#repo/fields';
import { bindFields } from '#repo/fields/internal';
import { connect, type MappingOf } from '#repo/source-domain';
import { ClippedText, Field } from '#repo/components';
import { ActingPerson, MayCreate } from './acting.ts';
import { Booking, BookingCodes, ConfirmBooking, RemoveBooking, SubmitBooking } from './booking.ts';
import { Bookings, Cancel, Confirm, Create, Decline, Edit, Finish, Remove, Repeat, Resend } from './bookings/Bookings.ts';
import { Demo } from './demo.ts';
import { BookingApi as DemoApi } from './testing/booking-api.ts';
import { Person } from './directory.ts';
import { Room } from './room.ts';
const BookingTime = Admin.When.annotate({ title: 'Time' });

class MayManage extends RpcMiddleware.Service<MayManage>()('Demo/MayManage') {}
class CloseRoom extends Domain.Command('CloseRoom', {
	middleware: [ActingPerson, MayManage],
	input: { roomId: Schema.String }
}) {}
class MayList extends RpcMiddleware.Service<MayList>()('Demo/MayList') {}
class MayOpen extends RpcMiddleware.Service<MayOpen>()('Demo/MayOpen') {}
class RoomPage extends Domain.Query('RoomPage', { middleware: [MayList, MayOpen] }) {}
class RoomCount extends Domain.Query('RoomCount', { middleware: [MayList] }) {}
class RoomLastPage extends Domain.Query('RoomLastPage', { middleware: [MayList, MayOpen] }) {}
class RoomRecord extends Domain.Query('RoomRecord', { middleware: [MayOpen] }) {}
class RoomActions extends Domain.Query('RoomActions', { middleware: [MayList] }) {}
class RoomChoices extends Domain.Query('RoomChoices', { middleware: [MayOpen] }) {}
const DemoAdmin = Admin.Panel('Demo', { serves: DemoApi, resources: [Bookings] });
const { reads } = Bookings;
const pair = [Confirm, Decline];
const fixed = [Confirm, Decline] as const;
const names: string[] = ['Confirm'];
const flag = names.length > 1;

`;

const ACTION = `export const action = Admin.Action('Confirm', {
	command: ConfirmBooking,
	right: ActingPerson,
	on: Booking,
	title: 'Confirm',
	when: { status: ['requested'] },
	given: { bookingId: 'id', roomId: 'roomId' }
});
`;

const AT_ONCE = ACTION.replace("	title: 'Confirm',", "	title: 'Confirm',\n	ask: false,");

const SUGGESTING = `export const action = Admin.Action('Create', {
	command: SubmitBooking,
	right: MayCreate,
	title: 'Create booking',
	given: { bookingId: Admin.NewId },
	suggests: { end: () => 1 }
});
`;

const RESOURCE = `export const resource = Admin.Resource('Bookings', {
	schema: Booking,
	right: ActingPerson,
	reads,
	title: 'code',
	search: ['personId'],
	filters: ['status'],
	sorts: ['start'],
	list: ['code'],
	detail: ['code'],
	create: Create,
	update: Edit,
	actions: [
		Confirm,
		Decline
	]
});
`;

const OPENING = RESOURCE.replace(
	"	filters: ['status'],",
	"	filters: ['status'],\n	open: { status: ['confirmed'] },"
);

const DATED = RESOURCE.replace(
	'	create: Create,',
	`	calendar: {
		start: 'start',
		end: 'end',
		beside: 'roomId',
		name: ['reason', 'teamId'],
		outlined: { status: ['requested'] },
		where: { status: ['requested', 'confirmed'] }
	},
	create: Create,`
);

const WEEK = `${DATED}
type Asked = Admin.Listing<typeof resource>;
export const week: Asked = {
	search: '',
	filters: { start: [{ to: 2 }], end: [{ from: 1 }], status: ['confirmed'] },
	sort: { by: 'end', descending: false },
	take: 100
};
`;

const BESIDE_DAY = `const Visit = Schema.Struct({
	id: Schema.String,
	start: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	end: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	left: Schema.NullOr(Schema.Int).annotate({ admin: { kind: 'dateTime' } }),
	day: Schema.String.pipe(Admin.refersTo(() => Room)),
	bay: Schema.String.pipe(Admin.refersTo(() => Room))
});
export const Visits = Admin.Resource('Visits', {
	schema: Visit,
	title: 'id',
	right: MayOpen,
	reads: { list: RoomRecord, total: RoomRecord, lastPage: RoomRecord, record: RoomRecord },
	calendar: { start: 'start', end: 'end', beside: 'bay' }
});
`;

const RULED = RESOURCE.replace(
	'	create: Create,',
	`	access: {
		code: {
			hidden: ({ values }) => values.status === 'declined',
			readOnly: ({ values }) => values.id !== undefined
		}
	},
	create: Create,`
);

const ALWAYS = RESOURCE.replace(
	'	create: Create,',
	'	access: {\n		code: { hidden: () => false }\n	},\n	create: Create,'
);

const ROOMS = `export const Rooms = Admin.Resource('Rooms', {
	schema: Room,
	title: 'name',
	right: { list: MayList, record: MayOpen },
	reads: {
		list: RoomPage,
		total: RoomCount,
		lastPage: RoomLastPage,
		record: RoomRecord,
		available: RoomActions,
		choices: RoomChoices
	}
});
`;

const EDITING = ROOMS.replace("	title: 'name',\n", "	title: 'name',\n	editInList: ['name'],\n");

const LISTING = ROOMS.replace(
	"	title: 'name',\n",
	`	title: 'name',
	lists: [
		{ of: () => Bookings, through: 'roomId' }
	],
`
);

const SHELVES = `import { MayOpenRooms } from './acting.ts';
import { Records } from './records.ts';
const about = { right: MayOpenRooms };
const Shelf = Schema.Struct({ id: Schema.String, name: Schema.String });
class ShelfRecord extends Records.Aggregate('Shelf', { ...about, schema: Shelf }) {}
const Book = Schema.Struct({
	id: Schema.String,
	shelfId: Schema.NullOr(Schema.String).pipe(Admin.refersTo(() => ShelfRecord.schema)),
	roomId: Schema.String.pipe(Admin.refersTo(() => Room))
});
class BookRecord extends Records.Aggregate('Book', { ...about, schema: Book }) {}
class Books extends Records.Resource('Books', { ...about, from: BookRecord, title: 'id' }) {}
export class Shelves extends Records.Resource('Shelves', {
	...about,
	from: ShelfRecord,
	title: 'name',
	lists: [
		{ of: () => Books, through: 'shelfId' }
	]
}) {}
`;

const UNCLASSED = `${SHELVES.replace(/export class Shelves extends (.*)\) \{\}/s, 'const Shelves = $1);')}
export const resources = Records.all(Books, Shelves);
`;

const DENIED = `${ROOMS}
type Calls = Admin.Source<typeof Rooms>;
type Denied<Call extends 'list' | 'total' | 'lastPage' | 'get' | 'choices'> = Extract<
	Effect.Error<ReturnType<Calls[Call]>>,
	{ readonly _tag: 'Denied' }
>['rights'][number];
export const list: Denied<'list'> = 'Demo/MayList';
export const total: Denied<'total'> = 'Demo/MayList';
export const lastPage: Denied<'lastPage'> = 'Demo/MayList';
export const get: Denied<'get'> = 'Demo/MayOpen';
export const choices: Denied<'choices'> = 'Demo/MayOpen';
`;

const RIGHT = `export const action = Admin.Action('Close', {
	command: CloseRoom,
	right: MayManage,
	title: 'Close room'
});
`;

const METRIC = `const Counted = Admin.Resource('Bookings', {
	schema: Booking,
	right: ActingPerson,
	reads,
	title: 'code',
	filters: ['status', 'end'],
	filterAs: { end: BookingTime }
});
export const metric = Admin.Metric('PerRoom', {
	of: Counted,
	filters: { status: ['requested'] },
	period: 'end',
	by: 'roomId'
});
export const dashboard = Admin.Dashboard('Overview', {
	metrics: [metric],
	periods: ['last 7 days', 'last 30 days'],
	startsWith: 'last 30 days'
});
`;

const FIGURES = `import { MayOpenRooms } from './acting.ts';
import { Records } from './records.ts';
import { TallyWithFigure } from '#repo/core';
const about = { right: MayOpenRooms };
const Sale = Schema.Struct({
	id: Schema.String,
	state: Schema.Literals(['open', 'paid']),
	price: Schema.NullOr(Admin.Money('EUR')),
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } })
});
class SaleRecord extends Records.Aggregate('Sale', { ...about, schema: Sale }) {}
class Sales extends Records.Resource('Sales', {
	...about,
	from: SaleRecord,
	title: 'id',
	filters: ['state', 'at']
}) {}
class SaleTally extends Domain.Query('SaleTally', {
	middleware: [ActingPerson],
	success: TallyWithFigure
}) {}
const ByHand = Admin.Resource('SalesByHand', {
	schema: Sale,
	right: ActingPerson,
	reads: { ...reads, tally: SaleTally },
	title: 'id',
	filters: ['state', 'at']
});
export const PerDay = Admin.Metric('PerDay', { of: Sales, sum: 'price', period: 'at', trend: true });
export const Goal = Admin.Metric('Goal', { of: Sales, average: 'price', goal: 100 });
export const Hand = Admin.Metric('Hand', { of: ByHand, sum: 'price', period: 'at', trend: true });
`;

const IN_ROWS = `${FIGURES.replace(
	'success: TallyWithFigure',
	'success: Admin.TallyWithEach'
).replace(
	'const Sale = Schema.Struct({',
	`const Buyer = Schema.Struct({ id: Schema.String });
const Bought = Schema.String.pipe(Admin.refersTo(() => Buyer));
const Sale = Schema.Struct({
	buyerId: Bought,
	friendIds: Schema.Array(Bought),`
)}
const Buyers = Admin.Resource('Buyers', { schema: Buyer, right: ActingPerson, reads, title: 'id' });
export const panel = Admin.Panel('Shop', {
	serves: { commands: [] },
	resources: [ByHand, Buyers],
	cards: [
		{
			inRowsOf: Buyers,
			through: 'buyerId',
			metrics: [Hand]
		}
	]
});
`;

const COUNTS = "of: ByHand, filters: { state: ['open'] }";

const AS_BOOLEAN = IN_ROWS.replace(
	"of: ByHand, sum: 'price', period: 'at', trend: true",
	COUNTS
).replace("through: 'buyerId',", "through: 'buyerId',\n			as: 'boolean',");

const BESIDE = IN_ROWS.replace(
	`{
			inRowsOf: Buyers,
			through: 'buyerId',
			metrics: [Hand]
		}`,
	`{
			besideListOf: ByHand,
			metrics: [Hand]
		},
		{
			onRecordsOf: Buyers,
			through: 'friendIds',
			metrics: [Hand]
		}`
);

const SPLIT = `import { MayOpenRooms } from './acting.ts';
import { Records } from './records.ts';
const about = { right: MayOpenRooms };
const Texts = Admin.Languages({ en: 'English', de: 'German' });
const Note = Schema.Struct({
	id: Schema.String,
	open: Schema.Boolean,
	read: Schema.NullOr(Schema.Boolean),
	text: Texts.text(Schema.String)
});
class NoteRecord extends Records.Aggregate('Note', { ...about, schema: Note }) {}
class Notes extends Records.Resource('Notes', {
	...about,
	from: NoteRecord,
	title: 'id',
	filters: ['open', 'read', 'text']
}) {}
export const metric = Admin.Metric('OpenNotes', {
	of: Notes,
	filters: { read: [true] },
	by: 'open'
});
`;

const SPANS = `import { MayOpenRooms } from './acting.ts';
import { Records } from './records.ts';
import { oneOf, type Table } from '#repo/source-domain';
const about = { right: MayOpenRooms };
const Offer = Schema.Struct({
	id: Schema.String,
	price: Schema.NullOr(Schema.Number),
	came: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	note: Schema.String,
	home: Schema.NullOr(Admin.Country())
});
class OfferRecord extends Records.Aggregate('Offer', { ...about, schema: Offer }) {}
class Offers extends Records.Resource('Offers', {
	...about,
	from: OfferRecord,
	title: 'id',
	filters: ['price', 'came', 'note', 'home']
}) {}
export const metric = Admin.Metric('Dear', {
	of: Offers,
	filters: { price: [{ from: 100 }, null], came: [{ to: '2026-12-24' }], note: [{ contains: 'new' }], home: ['DE', null] }
});
const Asked = Schema.Struct({
	price: Admin.filterOf(Offer.fields.price),
	came: Admin.filterOf(Offer.fields.came),
	note: Admin.filterOf(Offer.fields.note),
	home: Admin.filterOf(Offer.fields.home)
});
export const count = (offers: Table<typeof Offer.Type>, asked: typeof Asked.Type) =>
	offers.count(oneOf(asked, 0));
`;

const BY_HAND = `import { tallyOf, type Table } from '#repo/source-domain';
declare const visits: Table<{ readonly id: string; readonly guest: string }>;
export const counted = tallyOf(visits, {
	selection: { where: {} },
	before: null,
	by: 'guest'
});
`;

const PANEL = `const Some = Admin.Resource('Bookings', {
	schema: Booking,
	right: ActingPerson,
	reads,
	title: 'code',
	create: Create,
	update: Edit,
	actions: [Confirm, Decline, Finish, Cancel, Repeat, Resend]
});
export const panel = Admin.Panel('Demo', {
	serves: DemoApi,
	resources: [Some],
	leftOut: [RemoveBooking]
});
`;

const SOURCE = `type Source = Admin.Source<typeof Bookings>;
export const decline = (source: Source) =>
	source.run(Decline, { bookingId: 'b1', roomId: 'r1', message: 'Closed' }, { commandId: 'c1' });
export const list = (source: Source) =>
	source.list(
		{ search: '', filters: { status: ['requested'] }, sort: { by: 'start', descending: false }, take: 25 },
		null
	);
`;

const FAILURE = `type Failure = Extract<Admin.RunFailure<typeof Create>, { readonly _tag: 'Denied' }>;
export const rights: ReadonlyArray<Failure['rights'][number]> = ['Demo/ActingPerson', 'Demo/MayCreate'];
export const isEnded = ({ error }: Failure) => error._tag === 'SessionEnded';
export const isRefused = ({ error }: Failure) => error._tag === 'NotAllowed';
type Unread = Extract<Admin.ReadFailure<typeof Bookings, 'list'>, { readonly _tag: 'Denied' }>;
export const isOver = ({ error }: Unread) => error._tag === 'SessionEnded';
`;

const SHARED = `class Refused extends Schema.TaggedError<Refused>()('Refused', {}) {}
class Reader extends RpcMiddleware.Service<Reader>()('Demo/Reader', { error: Refused }) {}
class Opener extends RpcMiddleware.Service<Opener>()('Demo/Opener', { error: Refused }) {}
class Shared extends Domain.Query('Shared', { middleware: [ActingPerson, Reader, Opener] }) {}
export const denied: Admin.Denied<typeof Shared> = {
	_tag: 'Denied',
	rights: ['Demo/Reader', 'Demo/Opener'],
	error: new Refused()
};
`;

const PARTS = [
	'list',
	'total',
	'lastPage',
	'record',
	'row',
	'found',
	'available',
	'choices',
	'tally',
	'refusedCursor'
] as const;

const SOURCE_OF = `declare const mapping: MappingOf<typeof Bookings>;
const { ${PARTS.join(', ')} } = mapping;
export const source = connect(DemoApi).source(Bookings, {
${PARTS.map((part) => `	${part}: ${part},\n`).join('')}});
`;

const READS = ['list', 'total', 'lastPage', 'record'] as const;

const READ_BY = RESOURCE.replace(
	'	reads,\n',
	`	reads: {
${READS.map((read) => `		${read}: reads.${read},\n`).join('')}	},
`
);

const SERVED = `declare const mapping: MappingOf<typeof Bookings>;
class SmallApi extends Domain.Api('SmallApi', {
	model: Demo,
	queries: ['BookingPage', 'BookingCount', 'BookingLastPage', 'BookingRecord', 'BookingActions', 'BookingOptions', 'BookingTally']
}) {}
export const source = connect(SmallApi).source(
	Bookings,
	mapping
);
`;

const SEVERAL = `import { DemoApi as WholeApi } from './demo.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';
class SmallApi extends Domain.Api('SmallApi', { model: Demo, queries: ['BookingPage'] }) {}
export const small = connect(SmallApi).layer;
export const sources = connect(WholeApi).sources(
	Rooms,
	Repairs
);
`;

const PLACED = `class RowsAt extends Domain.Query('RowsAt', {
	middleware: [ActingPerson],
	input: { take: Schema.Int, after: Admin.After },
	success: Schema.Struct({
		entries: Schema.Array(Booking),
		previous: Schema.NullOr(Schema.String),
		before: Schema.NullOr(Schema.String),
		next: Schema.NullOr(Schema.String)
	})
}) {}
const { list, ...others } = Bookings.reads;
const Listed = Admin.Resource('Listed', {
	schema: Booking,
	title: 'code',
	right: ActingPerson,
	reads: { ...others, list: RowsAt }
});
export const listAt: MappingOf<typeof Listed>['listAt'] = (
	{ take }: Admin.Listing<typeof Listed>,
	after: Admin.ListPlace
) => ({ take, after });
`;

const ANSWERING = `class Rows extends Domain.Query('Rows', {
	middleware: [ActingPerson],
	success: Schema.Struct({
		entries: Schema.Array(Booking),
		previous: Schema.NullOr(Schema.String),
		next: Schema.NullOr(Schema.String)
	})
}) {}
class RowTotal extends Domain.Query('RowTotal', {
	middleware: [ActingPerson],
	success: Schema.Int
}) {}
class RowEnd extends Domain.Query('RowEnd', {
	middleware: [ActingPerson],
	success: Schema.NullOr(Schema.String)
}) {}
class RowRecord extends Domain.Query('RowRecord', {
	middleware: [ActingPerson],
	success: Schema.NullOr(Booking)
}) {}
const Listed = Admin.Resource('Listed', {
	schema: Booking,
	title: 'code',
	right: ActingPerson,
	reads: { list: Rows, total: RowTotal, lastPage: RowEnd, record: RowRecord }
});
class Rowed extends Domain.Model('Rowed', {
	aggregates: [BookingCodes],
	queries: [Rows, RowTotal, RowEnd, RowRecord]
}) {}
class RowsApi extends Domain.Api('RowsApi', { model: Rowed }) {}
declare const mapping: MappingOf<typeof Listed>;
export const source = connect(RowsApi).source(
	Listed,
	mapping
);
`;

const OWN_COUNT = ANSWERING.replace(
	'	success: Schema.Int',
	'	input: { status: Admin.filterOf(Booking.fields.status) },\n	success: Schema.Int'
)
	.replace("'Listed', {\n", "'Listed', {\n	filters: ['status'],\n")
	.replace('	mapping\n', '	{ ...mapping, total: ({ filters: { status } }) => ({ status }) }\n');

const ALONE = ANSWERING.replace(
	'const Listed',
	"class RowActions extends Domain.Query('RowActions', {\n	middleware: [ActingPerson],\n	success: Admin.Available(['Create'])\n}) {}\nconst Listed"
)
	.replace('RowRecord]', 'RowRecord, RowActions]')
	.replace("'Listed', {\n", "'Listed', {\n	create: Create,\n")
	.replace('record: RowRecord }', 'record: RowRecord, available: RowActions }');

const STARS = `const wordsFor = (value: number) => value + ' of 5 stars';

export const stars: FieldType<number> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, wordsFor(value)),
	display: (h, { value }) => h.span.children(wordsFor(value)),
	text: ({ value }) => wordsFor(value),
	input: (h, entered) => {
		const { options, describedBy } = controlOf(entered);
		return Field(
			h,
			options,
			h.input
				.attrs({ id: entered.id, type: 'range', min: '0', max: '5', 'aria-describedby': describedBy })
				.disabled(entered.readOnly || entered.busy)
				.value(entered.draft)
				.on('input', ({ value }) => entered.onChange(value))
		);
	},
	draft: String,
	parse: (draft) => (draft === '' ? undefined : Number(draft))
};
export const fields = bindFields(DemoAdmin, { ...fieldTypes, stars });
`;

const REGISTRY = `const { text, number, boolean, dateTime } = fieldTypes;
export const fields = bindFields(DemoAdmin, { text, number, boolean, dateTime });
export const start = fields.of(Bookings).start.draft(1);
`;

const PAGES = `const Paged = Schema.Struct({ id: Schema.String, page: Schema.Int, sheet: Schema.Int });
export const resource = Admin.Resource('Paged', {
	schema: Paged,
	right: ActingPerson,
	reads,
	title: 'id',
	filters: ['sheet']
});
`;

const UNSORTED = `import type { ListAddress } from '#repo/core/internal';
const usual = {
	schema: Room,
	right: ActingPerson,
	reads,
	title: 'name'
} as const;
const Nothing = Admin.Resource('Nothing', usual);
const Empty = Admin.Resource('Empty', { ...usual, sorts: [] });
export const same: typeof Nothing.sorts = Empty.sorts;
export const back: typeof Empty.sorts = Nothing.sorts;
export const order: ListAddress<typeof Empty>['sort'] = 'id.asc';
`;

const PEOPLE = `const People = Admin.Resource('People', {
	schema: Person,
	right: ActingPerson,
	reads,
	title: 'name',
	list: ['name'],
	detail: ['name']
});
const panel = Admin.Panel('Demo', { serves: { commands: [] }, resources: [People] });
const { choices, tags, relations, ...types } = fieldTypes;
export const fields = bindFields(panel, types);
`;

const MOVE = `const Tool = Schema.Struct({
	id: Schema.String,
	shelf: Schema.optionalKey(Schema.String)
});
class MoveTool extends Domain.Command('MoveTool', {
	middleware: [ActingPerson],
	input: { toolId: Schema.String, shelf: Schema.optionalKey(Schema.String) }
}) {}
export const action = Admin.Action('Move', {
	command: MoveTool,
	right: ActingPerson,
	on: Tool,
	title: 'Move',
	given: { toolId: 'id', shelf: 'shelf' }
});
`;

const TEXTS = `const { text } = Admin.Languages({ en: 'English', de: 'German' });
const Title = Schema.String;
export const title = text(Title, {
	de: Title.check(Schema.isMaxLength(40))
});
`;

interface Case {
	readonly name: string;
	readonly valid: string;
	readonly change: readonly [from: string, to: string];
	readonly line?: string;
	readonly message: string;
}

const VIEWS = `import { pagesOf } from '#repo/ui';
declare const rest: { sources: never; person: never; holds: never; account: never };
export const pages = pagesOf(DemoAdmin, {
	...rest,
	title: 'Demo',
	fieldTypes,
	views: { Bookings: { cells: { code: (h, { value }) => h.span.children(String(value.trim())) } } }
});
`;

const OWN_PAGE = `import { pagesOf } from '#repo/ui';
import type { Component } from 'effect/ui';
declare const rest: { sources: never; person: never; holds: never; account: never };
declare const Rules: Component.Mountable<Record<never, never>, never>;
declare const OfStreet: Component.Mountable<{ readonly street: string }, never>;
const WithPage = Admin.Panel('Demo', { serves: DemoApi, resources: [Bookings], pages: [Admin.Page('HouseRules')] });
export const pages = pagesOf(WithPage, {
	...rest,
	title: 'Demo',
	fieldTypes,
	views: { HouseRules: { page: Rules } }
});
`;

const lacking = (valid: string, change: Case['change'], line = change[1]): Case => ({
	name: `a field the schema lacks: ${change[1]}`,
	valid,
	change,
	line,
	message: '"room"'
});

const unguarded = (read: string, own: string, other: string, right: string): Case => ({
	name: `the ${read} lacks the right ${right}`,
	valid: ROOMS,
	change: [`${read}: ${own}`, `${read}: ${other}`],
	message: `${other} does not carry the right Demo/${right}`
});

const misnamed = (call: string, own: string, other: string): Case => ({
	name: `a refused ${call} names the other right`,
	valid: DENIED,
	change: [`${call}: Denied<'${call}'> = '${own}'`, `${call}: Denied<'${call}'> = '${other}'`],
	message: `'"${other}"' is not assignable to type '"${own}"'`
});

const missing = (valid: string, name: string, line: string, part: string): Case => ({
	name,
	valid,
	change: [part, ''],
	line,
	message: 'is missing'
});

const CASES: readonly Case[] = [
	...PARTS.map((part) =>
		missing(SOURCE_OF, `a source without ${part}`, 'source(Bookings, {', `	${part}: ${part},\n`)
	),
	...READS.map((read) =>
		missing(
			READ_BY,
			`a definition without the query ${read}`,
			'reads: {',
			`		${read}: reads.${read},\n`
		)
	),
	{
		name: 'an api that does not serve a query of the definition',
		valid: SERVED,
		change: ["'BookingCount', ", ''],
		line: '	Bookings,',
		message: 'SmallApi does not serve BookingCount'
	},
	{
		name: 'several resources of an api that serves none of them',
		valid: SEVERAL,
		change: ['connect(WholeApi)', 'connect(SmallApi)'],
		line: '	Rooms,',
		message: 'SmallApi does not serve RoomPage'
	},
	{
		name: 'a resource among several without a mapping of its own',
		valid: SEVERAL,
		change: ['	Repairs\n', '	Bookings\n'],
		line: '	Rooms,',
		message: "Property 'mapping' is missing in type 'typeof Bookings'"
	},
	{
		name: 'an action without a record and no query that tells who may run it',
		valid: ALONE,
		change: [', available: RowActions', ''],
		line: '	Listed,',
		message: 'Create runs without a record, so reads needs the query available'
	},
	{
		name: 'a list that answers no page',
		valid: ANSWERING,
		change: ['		previous: Schema.NullOr(Schema.String),\n', ''],
		line: '	Listed,',
		message: 'Rows does not answer a page with entries, previous and next'
	},
	{
		name: 'a list at a position without the cursor of its first row',
		valid: PLACED,
		change: ['		before: Schema.NullOr(Schema.String),\n', ''],
		line: 'export const listAt',
		message: 'RowsAt does not answer before, the cursor of its first row'
	},
	{
		name: 'a list at a position whose query takes a cursor alone',
		valid: PLACED,
		change: ['after: Admin.After', 'after: Schema.NullOr(Schema.String)'],
		line: 'export const listAt',
		message: "Type 'ListPlace' is not assignable to type 'string | null'"
	},
	{
		name: 'a refused command names the error of every middleware',
		valid: FAILURE,
		change: ["'NotAllowed'", "'Elsewhere'"],
		message: 'have no overlap'
	},
	{
		name: 'a refusal names a right that has another error',
		valid: SHARED,
		change: ["'Demo/Opener']", "'Demo/ActingPerson']"],
		message: `'"Demo/ActingPerson"' is not assignable to type '"Demo/Reader" | "Demo/Opener"'`
	},
	unguarded('list', 'RoomPage', 'RoomRecord', 'MayList'),
	unguarded('list', 'RoomPage', 'RoomCount', 'MayOpen'),
	unguarded('total', 'RoomCount', 'RoomRecord', 'MayList'),
	unguarded('lastPage', 'RoomLastPage', 'RoomRecord', 'MayList'),
	unguarded('lastPage', 'RoomLastPage', 'RoomCount', 'MayOpen'),
	unguarded('record', 'RoomRecord', 'RoomCount', 'MayOpen'),
	unguarded('available', 'RoomActions', 'RoomRecord', 'MayList'),
	unguarded('choices', 'RoomChoices', 'RoomCount', 'MayOpen'),
	{
		name: 'choices that may be missing lack the right',
		valid: ROOMS.replace('choices: RoomChoices', 'choices: flag ? RoomChoices : undefined'),
		change: ['flag ? RoomChoices', 'flag ? RoomCount'],
		message: 'RoomCount does not carry the right Demo/MayOpen'
	},
	{
		name: 'a misspelled read',
		valid: ROOMS,
		change: ['choices: RoomChoices', 'choises: RoomChoices'],
		message: 'A resource has no read named choises'
	},
	...['list', 'lastPage'].map((call) => ({
		name: `a refused ${call} names a right it does not need`,
		valid: DENIED,
		change: [`'${call}'> = 'Demo/MayList'`, `'${call}'> = 'Demo/MayManage'`] as const,
		message: `'"Demo/MayManage"' is not assignable to type '"Demo/MayList" | "Demo/MayOpen"'`
	})),
	misnamed('total', 'Demo/MayList', 'Demo/MayOpen'),
	misnamed('get', 'Demo/MayOpen', 'Demo/MayList'),
	misnamed('choices', 'Demo/MayOpen', 'Demo/MayList'),
	...[
		[LISTING, 'Bookings', 'roomId', 'personId', 'Rooms'] as const,
		[LISTING, 'Bookings', 'roomId', 'code', 'Rooms'] as const,
		[SHELVES, 'Books', 'shelfId', 'roomId', 'Shelves'] as const
	].map(([valid, of, own, other, name]) => ({
		name: `${name} lists ${of} through ${other}, which does not refer to it`,
		valid,
		change: [`through: '${own}'`, `through: '${other}'`] as const,
		...(valid === SHELVES && { line: "extends Records.Resource('Shelves'" }),
		message: `The field ${other} of ${of} is no reference to the schema of ${name}. Declare it with Admin.refersTo`
	})),
	{
		name: 'a resource without a class lists another through a field that does not refer to it',
		valid: UNCLASSED,
		change: ["through: 'shelfId'", "through: 'roomId'"],
		line: 'Records.all(Books, Shelves)',
		message:
			'The field roomId of Books is no reference to the schema of Shelves. Declare it with Admin.refersTo'
	},
	{
		name: 'a list of something that is no resource',
		valid: SHELVES,
		change: ['of: () => Books', 'of: () => BookRecord'],
		line: "extends Records.Resource('Shelves'",
		message: 'Shelves lists something that is no resource'
	},
	{
		name: 'two rights of which one is missing',
		valid: ROOMS,
		change: ['right: { list: MayList, record: MayOpen }', 'right: { list: MayList }'],
		message: "Property 'record' is missing"
	},
	lacking(RESOURCE, ["title: 'code'", "title: 'room'"]),
	lacking(RESOURCE, ["search: ['personId']", "search: ['room']"]),
	lacking(RESOURCE, ["filters: ['status']", "filters: ['room']"]),
	lacking(RESOURCE, ["sorts: ['start']", "sorts: ['room']"]),
	lacking(RESOURCE, ["list: ['code']", "list: ['code', 'room']"]),
	lacking(RESOURCE, ["detail: ['code']", "detail: ['room']"]),
	lacking(EDITING, ["editInList: ['name']", "editInList: ['room']"]),
	{
		name: 'a list that changes a field with several values in one cell',
		valid: EDITING,
		change: ["editInList: ['name']", "editInList: ['equipment']"],
		message: '"equipment"'
	},
	lacking(ACTION, ["bookingId: 'id'", "bookingId: 'room'"]),
	{
		name: 'an action without a question that asks for an input',
		valid: AT_ONCE,
		change: [", roomId: 'roomId' }", ' }'],
		line: 'ask: false,',
		message: "'false' is not assignable to type 'true'"
	},
	...[
		{ asks: 'danger: true,', type: "'true' is not assignable to type 'false'" },
		{ asks: "text: () => 'Sure?',", type: "'() => string' is not assignable to type 'undefined'" },
		{
			asks: 'answer: () => ({ values: {} }),',
			type: "'() => { values: {}; }' is not assignable to type 'undefined'"
		}
	].map(({ asks, type }): Case => ({
		name: `an action without a question that has ${asks}`,
		valid: AT_ONCE,
		change: ['ask: false,', `ask: false, ${asks}`],
		line: "Admin.Action('Confirm'",
		message: type
	})),
	{
		name: 'a state the schema lacks',
		valid: ACTION,
		change: ["['requested']", "['asked']"],
		message: '"asked"'
	},
	{
		name: 'an input the command lacks',
		valid: ACTION,
		change: ["bookingId: 'id'", "bookingId: 'id', booking: 'id'"],
		message: "'string' is not assignable to type 'never'"
	},
	{
		name: 'an action without a right',
		valid: ACTION,
		change: ['	right: ActingPerson,\n', ''],
		line: "Admin.Action('Confirm'",
		message: "Property 'right' is missing"
	},
	{
		name: 'a resource without a right',
		valid: RESOURCE,
		change: ['	right: ActingPerson,\n', ''],
		line: "Admin.Resource('Bookings'",
		message: "Property 'right' is missing"
	},
	{
		name: 'a command without the named right',
		valid: RIGHT,
		change: ['command: CloseRoom', 'command: ConfirmBooking'],
		line: 'right: MayManage',
		message: 'ConfirmBooking does not carry the right Demo/MayManage'
	},
	{
		name: 'a right whose name is lost',
		valid: ACTION,
		change: ['right: ActingPerson', 'right: ActingPerson as Admin.Right'],
		message: 'ConfirmBooking does not carry the right'
	},
	{
		name: 'a read without the named right',
		valid: RESOURCE,
		change: ['right: ActingPerson,\n	reads', 'right: MayManage,\n	reads'],
		line: '	reads,',
		message: 'BookingPage does not carry the right Demo/MayManage'
	},
	{
		name: 'a metric of a resource that does not tally',
		valid: METRIC,
		change: [
			'	reads,\n',
			'	reads: { list: reads.list, total: reads.total, lastPage: reads.lastPage, record: reads.record },\n'
		],
		line: 'of: Counted',
		message: 'A metric counts with the query tally, so the reads of Bookings need it'
	},
	{
		name: 'a metric with a value that its filter does not have',
		valid: METRIC,
		change: ["status: ['requested']", "status: ['lost']"],
		message: '"lost"'
	},
	{
		name: 'a metric with an empty value of a field that always has one',
		valid: SPLIT.replace('read: [true]', 'open: [true]'),
		change: ['open: [true]', 'open: [null]'],
		message: "'null' is not assignable"
	},
	{
		name: 'a metric with a period of a filter that takes none',
		valid: METRIC,
		change: ["period: 'end'", "period: 'status'"],
		message: `'"status"' is not assignable to type '"end"'`
	},
	{
		name: 'a metric in parts of a field that nobody can filter by',
		valid: METRIC,
		change: ["by: 'roomId'", "by: 'code'"],
		message: `'"code"' is not assignable`
	},
	{
		name: 'a metric in parts of a text in several languages',
		valid: SPLIT,
		change: ["by: 'open'", "by: 'text'"],
		message: `'"text"' is not assignable to type 'PartOf<typeof Notes>`
	},
	{
		name: 'a metric with a period, of a resource that has no filter by a time',
		valid: SPLIT,
		change: ["by: 'open'", "period: 'open'"],
		message:
			'Notes has no filter by a time. Add a time to its filters, or give one in filterAs the values of Admin.When'
	},
	{
		name: 'a metric with a period of a filter that takes any text',
		valid: METRIC,
		change: ['filterAs: { end: BookingTime }', 'filterAs: { end: Schema.String }'],
		line: "period: 'end'",
		message: 'Bookings has no filter by a time'
	},
	{
		name: 'a metric with a number in the place of a span',
		valid: SPANS,
		change: ['price: [{ from: 100 }, null]', 'price: [100]'],
		message: "Type 'number' is not assignable to type"
	},
	{
		name: 'a metric with a bare text in the place of a text to look for',
		valid: SPANS,
		change: ["note: [{ contains: 'new' }]", "note: ['new']"],
		message: "Type 'string' is not assignable to type 'TextFilter'"
	},
	{
		name: 'a metric with a part of a country in the place of its code',
		valid: SPANS,
		change: ["home: ['DE', null]", "home: [{ contains: 'DE' }]"],
		message: "is not assignable to type 'string'"
	},
	{
		name: 'a query by hand for a number that the row holds as a text',
		valid: SPANS,
		change: [
			'Table<typeof Offer.Type>',
			'Table<{ readonly id: string; readonly price: string; readonly came: number; readonly note: string; readonly home: string | null }>'
		],
		line: '	offers.count(oneOf(asked, 0));',
		message: "Types of property 'price' are incompatible"
	},
	{
		name: 'a tally by hand in parts of a field that the row lacks',
		valid: BY_HAND,
		change: ["by: 'guest'", "by: 'gest'"],
		message: `'"gest"' is not assignable`
	},
	{
		name: 'a metric with sum, of a resource by hand whose tally counts alone',
		valid: FIGURES.replace(
			"of: ByHand, sum: 'price', period: 'at', trend: true",
			"of: ByHand, sum: 'price'"
		),
		change: ['success: TallyWithFigure', 'success: Admin.Tally'],
		line: "Admin.Metric('Hand'",
		message:
			'The query tally of SalesByHand counts and gives no sum, average or trend. Answer it with Admin.TallyWithFigure'
	},
	{
		name: 'a metric with average, of a resource by hand whose tally counts alone',
		valid: FIGURES.replace(
			"of: ByHand, sum: 'price', period: 'at', trend: true",
			"of: ByHand, average: 'price'"
		),
		change: ['success: TallyWithFigure', 'success: Admin.Tally'],
		line: "Admin.Metric('Hand'",
		message:
			'The query tally of SalesByHand counts and gives no sum, average or trend. Answer it with Admin.TallyWithFigure'
	},
	{
		name: 'a metric with trend, of a resource by hand whose tally counts alone',
		valid: FIGURES.replace(
			"of: ByHand, sum: 'price', period: 'at', trend: true",
			"of: ByHand, period: 'at', trend: true"
		),
		change: ['success: TallyWithFigure', 'success: Admin.Tally'],
		line: "Admin.Metric('Hand'",
		message:
			'The query tally of SalesByHand counts and gives no sum, average or trend. Answer it with Admin.TallyWithFigure'
	},
	{
		name: 'a number in rows, of a resource by hand whose tally has no numbers for each row',
		valid: IN_ROWS,
		change: ['success: Admin.TallyWithEach', 'success: TallyWithFigure'],
		line: 'metrics: [Hand]',
		message:
			'The query tally of SalesByHand gives no numbers for each row. Answer it with Admin.TallyWithEach'
	},
	...[
		['an average', "of: ByHand, average: 'price'"],
		['a last value', "of: ByHand, last: 'price', period: 'at'"],
		['parts', "of: ByHand, by: 'state'"]
	].map(([has, options]) => ({
		name: `${has} in rows`,
		valid: IN_ROWS.replace("of: ByHand, sum: 'price', period: 'at', trend: true", COUNTS),
		change: [COUNTS, String(options)] as const,
		line: 'metrics: [Hand]',
		message: `Hand has ${has}, and a row of Buyers shows a count or a sum. Use a metric that counts or has a sum`
	})),
	...[
		['a sum', "of: ByHand, sum: 'price'"],
		['a period', "of: ByHand, period: 'at'"]
	].map(([has, options]) => ({
		name: `${has} in rows as yes or no`,
		valid: AS_BOOLEAN,
		change: [COUNTS, String(options)] as const,
		line: 'metrics: [Hand]',
		message: `Hand has ${has}, and a row of Buyers says yes or no when there is a record or none. Use a metric that counts without a period`
	})),
	{
		name: 'a metric with an option that it does not know',
		valid: FIGURES,
		change: ["average: 'price', goal: 100 }", "average: 'price', goal: 100, titel: 'Aim' }"],
		message: 'A metric has no option titel'
	},
	{
		name: 'a metric that a type names without its options',
		valid: `${FIGURES}
export const named: Admin.MetricClass<'Named', typeof ByHand> = Admin.Metric('Named', { of: ByHand, sum: 'price' });
const options: Parameters<typeof Admin.Metric<'Summed', typeof ByHand>>[1] = { of: ByHand, sum: 'price' };
export const summed = Admin.Metric('Summed', options);
`,
		change: ["MetricClass<'Named'", "MetricClass<'Other'"],
		line: 'export const named',
		message: 'is not assignable'
	},
	{
		name: 'a number in rows through a field that refers to nothing',
		valid: IN_ROWS,
		change: ["through: 'buyerId'", "through: 'state'"],
		line: "through: 'state'",
		message:
			'The field state of SalesByHand is no reference to the schema of Buyers. Declare it with Admin.refersTo'
	},
	{
		name: 'a number in rows through a field with a list of references',
		valid: IN_ROWS,
		change: ["through: 'buyerId'", "through: 'friendIds'"],
		line: "through: 'friendIds'",
		message:
			'The field friendIds of SalesByHand holds a list of references, and a number in a row counts through a field with one reference'
	},
	{
		name: 'a number beside the list of another resource',
		valid: BESIDE,
		change: ['besideListOf: ByHand', 'besideListOf: Buyers'],
		line: 'metrics: [Hand]',
		message:
			'Hand counts SalesByHand, and the search and the filters of Buyers say nothing about them. Put it on a dashboard'
	},
	{
		name: 'a number on a record through a field that refers to nothing',
		valid: BESIDE,
		change: ["through: 'friendIds'", "through: 'state'"],
		line: "through: 'state'",
		message:
			'The field state of SalesByHand is no reference to the schema of Buyers. Declare it with Admin.refersTo'
	},
	{
		name: 'a sum over a text',
		valid: FIGURES,
		change: [
			"Admin.Metric('Goal', { of: Sales, average: 'price', goal: 100 })",
			"Admin.Metric('Goal', { of: Sales, sum: 'state', goal: 100 })"
		],
		message: `'"state"' is not assignable`
	},
	{
		name: 'a sum and an average at once',
		valid: FIGURES,
		change: [
			"Admin.Metric('Goal', { of: Sales, average: 'price', goal: 100 })",
			"Admin.Metric('Goal', { of: Sales, sum: 'price', average: 'price', goal: 100 })"
		],
		message: "Type 'string' is not assignable to type"
	},
	{
		name: 'a trend without a period',
		valid: FIGURES,
		change: [
			"Admin.Metric('PerDay', { of: Sales, sum: 'price', period: 'at', trend: true })",
			"Admin.Metric('PerDay', { of: Sales, sum: 'price', trend: true })"
		],
		message: "Property 'period' is missing"
	},
	{
		name: 'a goal over parts',
		valid: FIGURES,
		change: [
			"Admin.Metric('Goal', { of: Sales, average: 'price', goal: 100 })",
			"Admin.Metric('Goal', { of: Sales, average: 'price', goal: 100, by: 'state' })"
		],
		message: "Type 'string' is not assignable to type 'PartOf<typeof Sales> | undefined'"
	},
	{
		name: 'a dashboard that starts with a period it does not offer',
		valid: METRIC,
		change: ["startsWith: 'last 30 days'", "startsWith: 'last 90 days'"],
		message: `'"last 90 days"' is not assignable`
	},
	{
		name: 'a served command nobody names',
		valid: PANEL,
		change: [',\n	leftOut: [RemoveBooking]', ''],
		line: 'resources: [Some]',
		message: 'RemoveBooking is served, but no resource names it and leftOut does not list it'
	},
	{
		name: 'two actions with one name',
		valid: RESOURCE,
		change: ['Decline\n', 'Confirm\n'],
		line: '		Confirm',
		message: 'Two actions are named Confirm'
	},
	{
		name: 'an action with the name of the form',
		valid: RESOURCE,
		change: [
			'update: Edit',
			"update: Admin.Action('Create', { command: ConfirmBooking, right: ActingPerson, on: Booking, title: '' })"
		],
		message: 'Two actions are named Create'
	},
	{
		name: 'a list whose names are lost',
		valid: RESOURCE.replace('actions: [\n		Confirm,\n		Decline\n	]', 'actions: [...fixed, Cancel]'),
		change: ['...fixed', '...pair'],
		message: 'The types have lost the names of these actions'
	},
	{
		name: 'an action whose name is lost',
		valid: RESOURCE.replace(
			'Decline\n',
			"Admin.Action('Other', { command: ConfirmBooking, right: ActingPerson, title: '' })\n"
		),
		change: ["Action('Other'", 'Action(names.join()'],
		message: 'The types have lost the name of this action'
	},
	{
		name: 'an action on a record of another resource',
		valid: RESOURCE.replace(
			'Decline\n',
			"Admin.Action('Other', { command: ConfirmBooking, right: ActingPerson, title: '', on: Booking })\n"
		),
		change: ['on: Booking })', 'on: Room })'],
		message: 'is not assignable to type'
	},
	{
		name: 'a reason reads what the rejection lacks',
		valid: ACTION.replace(
			"title: 'Confirm',",
			"title: 'Confirm',\n	refusals: { StatusRefused: { text: ({ status }) => status } },"
		),
		change: ['({ status }) => status', '({ state }) => state'],
		message: "'state' does not exist"
	},
	{
		name: 'a second send with an input that the record does not give',
		valid: ACTION.replace(
			"title: 'Confirm',",
			`title: 'Confirm',
	refusals: {
		BookingMoved: { text: ({ by }) => by, sendAgain: ({ roomId }) => ({ roomId }) }
	},`
		),
		change: ['=> ({ roomId })', '=> ({ room: roomId })'],
		message: 'has no properties in common'
	},
	{
		name: 'a suggestion for an input that the command lacks',
		valid: SUGGESTING,
		change: ['{ end:', '{ until:'],
		message: "'until' does not exist"
	},
	{
		name: 'a suggestion of another type than its input',
		valid: SUGGESTING,
		change: ['=> 1', "=> 'one'"],
		message: "Type 'string' is not assignable to type 'number'"
	},
	{
		name: 'a rule reads a state the schema lacks',
		valid: RULED,
		change: ["'declined'", "'lost'"],
		message: '\'"lost"\' have no overlap'
	},
	{
		name: 'a rule reads a field the schema lacks',
		valid: RULED,
		change: ['values.status', 'values.state'],
		message: "Property 'state' does not exist"
	},
	{
		name: 'a rule for a field the schema lacks',
		valid: ALWAYS,
		change: ['		code: {', '		kode: {'],
		message: "'kode' does not exist"
	},
	{
		name: 'a condition with another name',
		valid: ALWAYS,
		change: ['hidden:', 'concealed:'],
		message: "'concealed' does not exist"
	},
	{
		name: 'a condition that answers with a text',
		valid: RULED,
		change: ['values.id !== undefined', 'values.id'],
		message: "Type 'string | undefined' is not assignable to type 'boolean'"
	},
	{
		name: 'a condition that forgets to answer',
		valid: RULED,
		change: ["values.status === 'declined'", "{ values.status === 'declined'; }"],
		message: "Type 'void' is not assignable to type 'boolean'"
	},
	{
		name: 'a field type without a skeleton',
		valid: STARS,
		change: ['	skeleton: TextSkeleton,\n', ''],
		line: 'const stars: FieldType<number>',
		message: "Property 'skeleton' is missing"
	},
	{
		name: 'a field type without a size',
		valid: STARS,
		change: ["	size: 'short',\n", ''],
		line: 'const stars: FieldType<number>',
		message: "Property 'size' is missing"
	},
	{
		name: 'a registry that draws no number, for a list with times',
		valid: REGISTRY,
		change: ['number, boolean, dateTime });', 'boolean });'],
		message: 'The registry has no field type for start'
	},
	{
		name: 'a registry that draws no list, for a person with teams',
		valid: PEOPLE,
		change: ["	list: ['name'],\n", ''],
		line: 'bindFields(panel, types)',
		message: 'The registry has no field type for teamIds'
	},
	{
		name: 'a calendar starts at a field that the schema does not have',
		valid: DATED,
		change: ["start: 'start'", "start: 'begin'"],
		message: `Type '"begin"' is not assignable to type '"`
	},
	{
		name: 'a calendar starts at a text',
		valid: DATED,
		change: ["start: 'start'", "start: 'code'"],
		message: `Type '"code"' is not assignable to type '"`
	},
	{
		name: 'a calendar ends at a time that can be empty',
		valid: BESIDE_DAY,
		change: ["end: 'end', beside", "end: 'left', beside"],
		message: `Type '"left"' is not assignable to type`
	},
	{
		name: 'a calendar stands beside a field that is no relation',
		valid: DATED,
		change: ["beside: 'roomId'", "beside: 'code'"],
		message: `Type '"code"' is not assignable to type`
	},
	{
		name: 'a calendar stands beside a relation with the name of a part of its address',
		valid: BESIDE_DAY,
		change: ["beside: 'bay'", "beside: 'day'"],
		message:
			'The relation day has the name of a part of the address of a calendar, so give the field another name'
	},
	{
		name: 'a calendar outlines a value that the field does not have',
		valid: DATED,
		change: ["outlined: { status: ['requested'] }", "outlined: { status: ['asked'] }"],
		message: `Type '"asked"' is not assignable to type`
	},
	{
		name: 'a calendar has an option that does not exist',
		valid: DATED,
		change: ["name: ['reason', 'teamId']", "names: ['reason', 'teamId']"],
		message: 'A calendar has no option names'
	},
	{
		name: 'the times of a calendar are filters for its source, and other fields are none',
		valid: WEEK,
		change: ['start: [{ to: 2 }]', 'begin: [{ to: 2 }]'],
		message: "'begin' does not exist in type"
	},
	{
		name: 'a filter with the name of a part of the address',
		valid: PAGES,
		change: ["filters: ['sheet']", "filters: ['page']"],
		message: 'The filter page has the name of a part of the address, so give the field another name'
	},
	{
		name: 'a list that nobody can sort has the order of its id, with sorts: [] and without sorts',
		valid: UNSORTED,
		change: ["'id.asc'", "'name.asc'"],
		message: `'"name.asc"' is not assignable to type '"id.asc" | "id.desc" | undefined'`
	},
	{
		name: 'an optional field for a required input',
		valid: MOVE,
		change: ["toolId: 'id'", "toolId: 'shelf'"],
		message: '"shelf"'
	},
	{
		name: 'a value of another type',
		valid: REGISTRY,
		change: ['draft(1)', "draft('1')"],
		message: "'string' is not assignable to parameter of type 'number'"
	},
	{
		name: 'a source gets an input the command lacks',
		valid: SOURCE,
		change: ["message: 'Closed'", "reason: 'Closed'"],
		message: "'reason' does not exist"
	},
	{
		name: 'a source gets a filter the list does not offer',
		valid: SOURCE,
		change: ["status: ['requested']", "status: ['lost']"],
		message: '"lost"'
	},
	{
		name: 'a source gets a value of the field where the filter has its own',
		valid: SOURCE.replace("status: ['requested']", "end: ['past']"),
		change: ["end: ['past']", 'end: [5]'],
		message: "Type 'number' is not assignable"
	},
	{
		name: 'a query of its own that takes one value where a filter gives several',
		valid: OWN_COUNT,
		change: ['Admin.filterOf(Booking.fields.status)', 'Schema.optional(Booking.fields.status)'],
		line: 'total: (',
		message: 'is not assignable'
	},
	{
		name: 'values for a field that is no filter',
		valid: RESOURCE.replace(
			"	filters: ['status'],",
			"	filters: ['status', 'end'],\n	filterAs: { end: Schema.Literals(['past']) },"
		),
		change: ['filterAs: { end:', 'filterAs: { start:'],
		message: 'The field start has values to filter by and is no filter, so add it to filters'
	},
	{
		name: 'an open value that the field does not have',
		valid: OPENING,
		change: ["open: { status: ['confirmed'] }", "open: { status: ['vanished'] }"],
		message: `Type '"vanished"' is not assignable`
	},
	{
		name: 'an open value of a field without a filter',
		valid: OPENING,
		change: ["open: { status: ['confirmed'] }", "open: { code: ['A'] }"],
		message: "'code' does not exist"
	},
	{
		name: 'a text in a language that the admin does not have',
		valid: TEXTS,
		change: ['	de: Title', '	fr: Title'],
		message: 'The admin has no language fr. It has en'
	},
	{
		name: 'a cell reads its value as another type',
		valid: VIEWS,
		change: ['value.trim()', 'value.toFixed()'],
		message: "'toFixed' does not exist on type 'string'"
	},
	{
		name: 'a page of the panel has no component',
		valid: OWN_PAGE,
		change: ['HouseRules: { page: Rules }', ''],
		message: "Property 'HouseRules' is missing"
	},
	{
		name: 'a panel with a page has no views',
		valid: OWN_PAGE,
		change: ['	views: { HouseRules: { page: Rules } }\n', ''],
		line: 'export const pages = pagesOf(WithPage, {',
		message: "'views' is missing"
	},
	{
		name: 'the component of a page asks for more than the person',
		valid: OWN_PAGE,
		change: ['page: Rules', 'page: OfStreet'],
		message: 'street'
	}
];

const wrongOf = ({ valid, change: [from, to] }: Case) => valid.replace(from, () => to);

let found: ReturnType<typeof compile>;

beforeAll(() => {
	found = compile(
		Object.fromEntries(
			CASES.flatMap((each, index) => [
				[`valid${index}`, HEAD + each.valid],
				[`wrong${index}`, HEAD + wrongOf(each)]
			])
		)
	);
}, 0);

test.each(CASES.map((each, index) => [each.name, each, index] as const))('%s', (_, each, index) => {
	expect(found.get(`valid${index}`)).toEqual([]);
	const lines = (HEAD + wrongOf(each)).split('\n');
	const errors = (found.get(`wrong${index}`) ?? []).map(({ line, message }) => ({
		line: lines[line - 1],
		message
	}));
	expect(errors).toEqual([
		{
			line: expect.stringContaining(each.line ?? each.change[1]),
			message: expect.stringContaining(each.message)
		}
	]);
});
