import * as Domain from '@alchemy.run/domain';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { connect } from '#repo/source-domain';
import { Accounts } from './accounts/Accounts.ts';
import { ActingPerson, MayCreate } from './acting.ts';
import { Booking, RemoveBooking, SubmitBooking } from './booking.ts';
import {
	Bookings,
	Cancel,
	Confirm,
	Create,
	Decline,
	Edit,
	Finish,
	Remove,
	Repeat,
	Resend
} from './bookings/Bookings.ts';
import { Demo } from './demo.ts';
import { Room } from './room.ts';
import { BookingApi as DemoApi } from './testing/booking-api.ts';
import { Repairs } from './repairs/Repairs.ts';

class MayManage extends RpcMiddleware.Service<MayManage>()('Demo/MayManage') {}
class MayList extends RpcMiddleware.Service<MayList>()('Demo/MayList') {}
class MayOpen extends RpcMiddleware.Service<MayOpen>()('Demo/MayOpen') {}
const roomInput = { input: { roomId: Schema.String } };
class CloseRoom extends Domain.Command('CloseRoom', {
	middleware: [ActingPerson, MayManage],
	...roomInput
}) {}
class OpenRoom extends Domain.Command('OpenRoom', { middleware: [ActingPerson], ...roomInput }) {}
class RoomPage extends Domain.Query('RoomPage', { middleware: [MayList, MayOpen] }) {}
class RoomCount extends Domain.Query('RoomCount', { middleware: [MayList] }) {}
class RoomLastPage extends Domain.Query('RoomLastPage', { middleware: [MayList, MayOpen] }) {}
class RoomRecord extends Domain.Query('RoomRecord', { middleware: [MayOpen] }) {}
class Unguarded extends Domain.Query('Unguarded', {}) {}

const yes = Boolean(1);
const no = Boolean(0);
const roomReads = {
	list: RoomPage,
	total: RoomCount,
	lastPage: RoomLastPage,
	record: RoomRecord
};
const misspelled: typeof roomReads = Object.assign({ choises: Unguarded }, roomReads);
const rooms = {
	schema: Room,
	title: 'name',
	right: { list: MayList, record: MayOpen },
	reads: roomReads
} as const;
const bookings = {
	schema: Booking,
	title: 'code',
	right: ActingPerson,
	reads: Bookings.reads,
	create: Create,
	update: Edit
} as const;

const Close = Admin.Action('Close', { command: CloseRoom, right: MayManage, title: 'Close' });
class CloseClass extends Admin.Action('Close', {
	command: CloseRoom,
	right: MayManage,
	title: 'Close'
}) {}
const All = Admin.Metric('All', { of: Bookings });
class AllClass extends Admin.Metric('All', { of: Bookings }) {}
const startsWith = 'last 30 days';
const Overview = Admin.Dashboard('Overview', { metrics: [All], startsWith });
class OverviewClass extends Admin.Dashboard('Overview', { metrics: [All], startsWith }) {}
const Rooms = Admin.Resource('Rooms', rooms);
const WithoutRemove = Admin.Resource('Bookings', {
	...bookings,
	actions: [Confirm, Decline, Finish, Cancel, Repeat, Resend]
});

const roomAction = (command: typeof CloseRoom | typeof OpenRoom) =>
	Admin.Action('Close', { command, right: MayManage, title: 'Close' });

const guardedBy = (middleware: readonly Admin.Right[]) =>
	class Guarded extends Domain.Command('Guarded', { middleware, input: {} }) {};
const guardedAction = (middleware: readonly Admin.Right[]) =>
	Admin.Action('Run', { command: guardedBy(middleware), right: MayManage, title: 'Run' });
class Sometimes extends Domain.Command('Sometimes', {
	middleware: no ? [MayManage] : [],
	input: {}
}) {}

const may =
	<Self>() =>
	(permission: string) =>
		RpcMiddleware.Service<Self>()(`May/${permission}`);
class MayA extends may<MayA>()('a') {}
class MayB extends may<MayB>()('b') {}
class OnlyA extends Domain.Command('OnlyA', { middleware: [MayA], input: {} }) {}

const place = Schema.Struct({ street: Schema.String, city: Schema.String });
class MoveRoom extends Domain.Command('MoveRoom', {
	middleware: [MayManage],
	input: { from: place, to: place }
}) {}
class OwnRoom extends Domain.Command('OwnRoom', {
	middleware: [MayManage],
	input: { name: Schema.String, contact: Schema.Struct({ name: Schema.String }) }
}) {}

class WriteRoom extends Domain.Command('WriteRoom', {
	middleware: [MayManage],
	input: { roomId: Schema.String, capacity: Room.fields.capacity, rate: Room.fields.rate }
}) {}
const Write = Admin.Action('Write', {
	command: WriteRoom,
	right: MayManage,
	title: 'Write',
	given: { roomId: Admin.NewId }
});

const panelOf = (resources: readonly Admin.AnyResource[]) =>
	Admin.Panel('Demo', { serves: DemoApi, resources });
const everything: readonly Admin.AnyResource[] = [Bookings, Rooms];
class HouseRules extends Admin.Page('HouseRules') {}
const withPages = (...pages: readonly Admin.AnyPage[]) =>
	Admin.Panel('Demo', { serves: DemoApi, resources: everything, pages });
const showing = (...dashboards: readonly Admin.AnyDashboard[]) =>
	Admin.Panel('Demo', { serves: DemoApi, resources: everything, dashboards });
const listing = (...fields: readonly string[]) =>
	Admin.Resource('Rooms', {
		...rooms,
		lists: fields.map((through) => ({ of: () => Bookings as Admin.AnyResource, through }))
	});
const Ended = Admin.Metric('Ended', { of: Bookings, period: 'end' });
const inRows = (
	metric: Admin.AnyMetric,
	through = 'roomId',
	metrics: readonly Admin.AnyMetric[] = [metric]
) => {
	const cards: readonly Admin.AnyCard[] = [{ inRowsOf: Rooms, through, metrics }];
	return Admin.Panel('Demo', { serves: DemoApi, resources: everything, cards });
};
const withCards = (...cards: readonly Admin.AnyCard[]) =>
	Admin.Panel('Demo', { serves: DemoApi, resources: everything, cards });
const servedTags = (...tags: readonly string[]) =>
	DemoApi.commands.filter(({ tag }) => tags.includes(tag));

class TwoCommands extends Domain.Api('TwoCommands', {
	model: Demo,
	commands: ['ConfirmBooking', 'CancelBooking']
}) {}

class TwoQueries extends Domain.Api('TwoQueries', {
	model: Demo,
	queries: ['BookingPage', 'BookingRecord']
}) {}

const forgotten = (tag: string) =>
	`${tag} is served, but no resource names it and leftOut does not list it`;

const aTime = { admin: { kind: 'dateTime' } } as const;
const Visit = Schema.Struct({
	id: Schema.String,
	start: Schema.Int.annotate(aTime),
	end: Schema.Int.annotate(aTime),
	left: Schema.NullOr(Schema.Int).annotate(aTime),
	seats: Schema.Int,
	note: Schema.String,
	state: Admin.Choice({ asked: 'Asked', agreed: 'Agreed' }),
	roomId: Schema.String.pipe(Admin.refersTo(() => Room)),
	roomIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => Room))),
	day: Schema.String.pipe(Admin.refersTo(() => Room))
});
const moveVisit = (...asked: ReadonlyArray<'start' | 'end' | 'roomId'>) =>
	Admin.Action('Move', {
		command: class MoveVisit extends Domain.Command('MoveVisit', {
			middleware: [MayManage],
			input: { visitId: Schema.String, ...Struct.pick(Visit.fields, asked) }
		}) {},
		right: MayManage,
		on: Visit,
		title: 'Move',
		given: { visitId: 'id' }
	});
const visits = { ...rooms, schema: Visit, title: 'note' } as const;
const dated = (calendar: object, options: object = {}) =>
	Admin.Resource('Visits', {
		...visits,
		...options,
		calendar: { start: 'start', end: 'end', ...calendar } as never
	});

test.each<[string, () => unknown, string]>([
	[
		'a calendar over a time that can be empty',
		() => dated({ end: 'left' }),
		'The calendar of Visits stands on left, and this field can be empty. A record without it would be in the list and in no week, so use a time that always has a value'
	],
	[
		'a calendar over a number that is no time',
		() => dated({ start: 'seats' }),
		"The calendar of Visits needs a time as its start and as its end, and seats is none. Use a number with the annotation admin: { kind: 'dateTime' }"
	],
	[
		'a calendar with one time for both ends',
		() => dated({ end: 'start' }),
		'The calendar of Visits has start as its start and as its end. Give it two different times'
	],
	[
		'a calendar beside a field that refers to nothing',
		() => dated({ beside: 'note' }),
		'The calendar of Visits puts the records of note side by side, and this field refers to no single record. Declare it with Admin.refersTo'
	],
	[
		'a calendar beside a field that refers to several records',
		() => dated({ beside: 'roomIds' }),
		'The calendar of Visits puts the records of roomIds side by side, and this field refers to no single record. Declare it with Admin.refersTo'
	],
	[
		'a calendar beside a relation with the name of a part of its address',
		() => dated({ beside: 'day' }),
		'The relation day has the name of a part of the address of a calendar, so give the field another name'
	],
	[
		'a calendar with a name from a field that does not exist',
		() => dated({ name: ['reason'] }),
		'The calendar of Visits names the field reason, which the schema does not have'
	],
	[
		'a calendar that chooses its records by a free text',
		() => dated({ where: { note: ['open'] } }),
		'The calendar of Visits chooses by note in where, and this field has no fixed set of values. Use a choice or a boolean'
	],
	[
		'a calendar that outlines a value that does not exist',
		() => dated({ outlined: { state: ['asked', 'gone'] } }),
		'The calendar of Visits names "gone" in outlined, which is no value of state'
	],
	[
		'a calendar that chooses by a field without a value',
		() => dated({ where: { state: [] } }),
		'The calendar of Visits gives no value for state in where. Name at least one, or leave the field out'
	],
	[
		'a calendar over a time whose filter has values of its own',
		() =>
			dated(
				{},
				{ filters: ['start'], filterAs: { start: Admin.When.annotate({ title: 'Start' }) } }
			),
		'The calendar of Visits asks for the values of start, and filterAs gives this filter values of its own. Take start out of filterAs'
	],
	[
		'a calendar whose update action does not ask for the end',
		() => dated({}, { update: moveVisit('start') }),
		'The calendar of Visits moves records, and Move does not ask for end'
	],
	[
		'a calendar whose update action does not ask for the relation of its columns',
		() => dated({ beside: 'roomId' }, { update: moveVisit('start', 'end') }),
		'The calendar of Visits moves records, and Move does not ask for roomId'
	],
	[
		'a calendar with an option that does not exist',
		() => dated({ besides: 'roomId' }),
		'The calendar of Visits has no option besides. It takes title, start, end, beside, name, outlined, where'
	],
	[
		'a command chosen from two',
		() =>
			Admin.Action('Close', { command: no ? CloseRoom : OpenRoom, right: MayManage, title: '' }),
		'OpenRoom does not carry the right Demo/MayManage'
	],
	[
		'a helper that takes several commands',
		() => roomAction(OpenRoom),
		'OpenRoom does not carry the right Demo/MayManage'
	],
	[
		'a read chosen from two',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				reads: { ...roomReads, list: no ? RoomPage : Unguarded }
			}),
		'Unguarded does not carry the right Demo/MayList'
	],
	[
		'a list that the record right does not guard',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				reads: { ...roomReads, list: yes ? RoomCount : RoomPage }
			}),
		'RoomCount does not carry the right Demo/MayOpen'
	],
	[
		'a last page that the record right does not guard',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				reads: { ...roomReads, lastPage: yes ? RoomCount : RoomPage }
			}),
		'RoomCount does not carry the right Demo/MayOpen'
	],
	[
		'a query for the actions without a record that the list right does not guard',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				reads: { ...roomReads, available: yes ? RoomRecord : RoomCount }
			}),
		'RoomRecord does not carry the right Demo/MayList'
	],
	[
		'a tally that is guarded only sometimes',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				reads: { ...roomReads, tally: yes ? Unguarded : RoomPage }
			}),
		'Unguarded does not carry the right Demo/MayList'
	],
	[
		'a command that is guarded only sometimes',
		() => Admin.Action('Run', { command: Sometimes, right: MayManage, title: '' }),
		'Sometimes does not carry the right Demo/MayManage'
	],
	[
		'a command whose guards have lost their types',
		() => guardedAction([ActingPerson]),
		'Guarded does not carry the right Demo/MayManage'
	],
	[
		'two rights whose names the types have lost',
		() => Admin.Action('Run', { command: OnlyA, right: MayB, title: '' }),
		'OnlyA does not carry the right May/b'
	],
	[
		'an action with another command',
		() => Admin.Resource('Rooms', { ...rooms, actions: [{ ...Close, command: OpenRoom }] }),
		'OpenRoom does not carry the right Demo/MayManage'
	],
	[
		'the spread of an action class',
		() => Admin.Resource('Rooms', { ...rooms, actions: [{ ...CloseClass, title: 'Shut' }] }),
		'An action of Rooms is no action. A spread copies nothing from a class, so declare it with Admin.Action.'
	],
	[
		'the spread of an action class with a new name, command and right',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				actions: [
					Close,
					{ ...CloseClass, actionName: 'Shut', command: CloseRoom, right: MayManage, given: {} }
				]
			}),
		'An action of Rooms is no action. A spread copies nothing from a class, so declare it with Admin.Action.'
	],
	[
		'the spread of a metric class',
		() => showing(Admin.Dashboard('Overview', { metrics: [{ ...AllClass }], startsWith })),
		'A metric of Overview is no metric. A spread copies nothing from a class, so declare it with Admin.Metric.'
	],
	[
		'a metric whose filter and period are one field',
		() => Admin.Metric('Late', { of: Bookings, filters: { end: ['upcoming'] }, period: 'end' }),
		'Late has end in filters and as its period, and a person chooses the period. Keep one of the two.'
	],
	[
		'an average in the rows of a list',
		() => inRows({ ...Ended, average: 'start' }),
		'Ended has an average, and a row of Rooms shows a count or a sum. Use a metric that counts or has a sum'
	],
	[
		'a metric in parts in the rows of a list',
		() => inRows(Admin.Metric('PerStatus', { of: Bookings, period: 'end', by: 'status' })),
		'PerStatus has parts, and a row of Rooms shows a count or a sum. Use a metric that counts or has a sum'
	],
	[
		'a sum as yes or no in the rows of a list',
		() =>
			withCards({
				inRowsOf: Rooms,
				through: 'roomId',
				as: 'boolean',
				metrics: [{ ...Ended, period: undefined, sum: 'start' }]
			}),
		'Ended has a sum, and a row of Rooms says yes or no when there is a record or none. Use a metric that counts without a period'
	],
	[
		'seven days as yes or no in the rows of a list',
		() => withCards({ inRowsOf: Rooms, through: 'roomId', as: 'boolean', metrics: [Ended] }),
		'Ended has a period, and a row of Rooms says yes or no when there is a record or none. Use a metric that counts without a period'
	],
	[
		'a last value without a time that says which one is the last',
		() => Admin.Metric('Newest', { of: Repairs, last: 'cost' }),
		'Newest has the last cost, and no time says which one is the last. Give it a period, or name the time in trend to draw each reading.'
	],
	[
		'the last value in the rows of a list',
		() => inRows({ ...Ended, last: 'start' }),
		'Ended has a last value, and a row of Rooms shows a count or a sum. Use a metric that counts or has a sum'
	],
	[
		'each reading on a dashboard',
		() => showing(Admin.Dashboard('Overview', { metrics: [{ ...Ended, readings: 'end' }] })),
		'Ended draws each reading by end, and only a card on a record shows that. Give it a period on Overview, or put it into cards with onRecordsOf.'
	],
	[
		'each reading beside a list',
		() => withCards({ besideListOf: Bookings, metrics: [{ ...Ended, readings: 'end' }] }),
		'Ended draws each reading by end, and only a card on a record shows that. Give it a period beside the list of Bookings, or put it into cards with onRecordsOf.'
	],
	[
		'a number in rows through a field whose type is lost and that refers to nothing',
		() => inRows(Ended, 'code'),
		'The field code of Bookings is no reference to the schema of Rooms. Declare it with Admin.refersTo'
	],
	[
		'one number twice in the rows of a list',
		() => inRows(Ended, 'roomId', [Ended, Ended]),
		'Ended stands in the rows of Rooms twice'
	],
	[
		'one yes or no twice in the rows of a list',
		() => {
			const entry = {
				inRowsOf: Rooms,
				through: 'roomId',
				as: 'boolean',
				metrics: [{ ...Ended, period: undefined }]
			} as const;
			return withCards(entry, entry);
		},
		'Ended stands in the rows of Rooms as yes or no twice'
	],
	[
		'a number beside the list of another resource',
		() => withCards({ besideListOf: Rooms, metrics: [Ended] }),
		'Ended counts Bookings, and the search and the filters of Rooms say nothing about them. Put it on a dashboard'
	],
	[
		'a metric in parts beside a list',
		() =>
			withCards({
				besideListOf: Bookings,
				metrics: [Admin.Metric('PerStatus', { of: Bookings, by: 'status' })]
			}),
		'PerStatus has parts by status, and a card beside the list of Bookings shows one number. Put it on a dashboard'
	],
	[
		'one number twice beside a list',
		() =>
			withCards(
				{ besideListOf: Bookings, metrics: [Ended] },
				{ besideListOf: Bookings, metrics: [Ended] }
			),
		'Ended stands beside the list of Bookings twice'
	],
	[
		'a number on a record through a field that refers to nothing',
		() => withCards({ onRecordsOf: Rooms, through: 'code', metrics: [Ended] }),
		'The field code of Bookings is no reference to the schema of Rooms. Declare it with Admin.refersTo'
	],
	[
		'numbers on the records of a resource of another panel',
		() =>
			Admin.Panel('Demo', {
				serves: DemoApi,
				resources: everything.filter((resource) => resource !== Rooms),
				cards: [{ onRecordsOf: Rooms, through: 'roomId', metrics: [Ended] }]
			}),
		'A card of Demo stands on a record of Rooms, which is no resource of the panel'
	],
	[
		'the spread of a dashboard class',
		() => showing({ ...OverviewClass }),
		'A dashboard of Demo is no dashboard. A spread copies nothing from a class, so declare it with Admin.Dashboard.'
	],
	[
		'a dashboard that counts a resource of another panel',
		() => {
			const resources: readonly Admin.AnyResource[] = [Rooms];
			return Admin.Panel('Demo', { serves: TwoQueries, resources, dashboards: [Overview] });
		},
		'All counts Bookings, which is no resource of the panel'
	],
	[
		'a dashboard with two metrics of one name',
		() => showing(Admin.Dashboard('Overview', { metrics: [All, AllClass], startsWith })),
		'Overview shows All twice'
	],
	[
		'two dashboards with one name',
		() => showing(Overview, OverviewClass),
		'Two dashboards are named Overview'
	],
	[
		'a page copied with a spread',
		() => withPages({ ...HouseRules }),
		'A page of Demo is no page. A spread copies nothing from a class, so declare it with Admin.Page.'
	],
	[
		'two pages with one name',
		() => withPages(HouseRules, HouseRules),
		'Two pages are named HouseRules'
	],
	[
		'a misspelled read whose type is lost',
		() => Admin.Resource('Rooms', { ...rooms, reads: misspelled }),
		'A resource has no read named choises'
	],
	[
		'a name chosen from two that is taken',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				actions: [
					Close,
					Admin.Action(no ? 'Shut' : 'Close', { command: CloseRoom, right: MayManage, title: '' })
				]
			}),
		'Two actions are named Close'
	],
	[
		'a typed list of resources that forgets a command',
		() => panelOf([WithoutRemove]),
		forgotten('RemoveBooking')
	],
	[
		'a filtered list of commands that are left out',
		() =>
			Admin.Panel('Demo', {
				serves: DemoApi,
				resources: [WithoutRemove],
				leftOut: servedTags('SubmitBooking')
			}),
		forgotten('RemoveBooking')
	],
	[
		'a command that is left out only sometimes',
		() =>
			Admin.Panel('Demo', {
				serves: DemoApi,
				resources: [WithoutRemove],
				leftOut: no ? [RemoveBooking] : []
			}),
		forgotten('RemoveBooking')
	],
	[
		'a form that exists only sometimes',
		() =>
			Admin.Panel('Demo', {
				serves: DemoApi,
				resources: [
					Admin.Resource('Bookings', {
						...bookings,
						create: no ? Create : undefined,
						actions: [Confirm, Decline, Finish, Cancel, Repeat, Resend, Remove]
					})
				]
			}),
		forgotten('SubmitBooking')
	],
	[
		'a resource with another read',
		() => panelOf([Bookings, { ...Rooms, reads: { ...roomReads, record: Unguarded } }]),
		'Unguarded does not carry the right Demo/MayOpen'
	],
	[
		'the spread of a resource class',
		() => panelOf([{ ...Bookings }]),
		'A resource of Demo is no resource. A spread copies nothing from a class, so declare it with Admin.Resource.'
	],
	[
		'the spread of a resource class with a new name and reads',
		() =>
			panelOf([
				Bookings,
				{ ...Bookings, resourceName: 'Archive', reads: Bookings.reads, actions: [] }
			]),
		'A resource of Demo is no resource. A spread copies nothing from a class, so declare it with Admin.Resource.'
	],
	[
		'an action whose command the Api does not serve',
		() =>
			Admin.Panel('Demo', {
				serves: TwoCommands,
				resources: [
					Admin.Resource('Bookings', {
						schema: Booking,
						title: 'code',
						right: ActingPerson,
						reads: Bookings.reads,
						actions: [Confirm, Cancel, Decline]
					})
				]
			}),
		'Decline runs DeclineBooking, which the Api does not serve. Add the aggregate or the decision that takes it to the model of the Api, and to the names that this Api serves if it lists them'
	],
	[
		'a source whose Api does not serve every query',
		() => connect(yes ? TwoQueries : DemoApi).source(Bookings, {} as never),
		['BookingCount', 'BookingLastPage', 'BookingActions', 'BookingOptions', 'BookingTally']
			.map((query) => `TwoQueries does not serve ${query}`)
			.join('\n')
	],
	[
		'a source whose Api does not serve the query of a secret',
		() => connect(yes ? TwoQueries : DemoApi).source(Accounts),
		['Page', 'Count', 'Tally', 'LastPage', 'Details', 'Actions', 'Choices', 'Secret']
			.map((query) => `TwoQueries does not serve Account${query}`)
			.join('\n')
	],
	[
		'two resources with one name',
		() =>
			Admin.Panel('Demo', {
				serves: DemoApi,
				resources: [Bookings, Admin.Resource('Bookings', rooms)]
			}),
		'Two resources are named Bookings'
	],
	[
		'a list through a field that refers to something else',
		() => panelOf([Bookings, listing('roomId', 'personId')]),
		'The field personId of Bookings is no reference to the schema of Rooms. Declare it with Admin.refersTo'
	],
	[
		'a list of a resource that the panel does not have',
		() => {
			const resources: readonly Admin.AnyResource[] = [listing('roomId')];
			return Admin.Panel('Demo', { serves: TwoQueries, resources });
		},
		'Rooms lists Bookings, which is no resource of the panel'
	],
	[
		'one list twice',
		() => panelOf([Bookings, listing('roomId', 'roomId')]),
		'Rooms lists bookings.roomId twice'
	],
	[
		'a filter with the name of a part of the address whose type is lost',
		() => {
			const filters: string[] = ['size', 'cursor'];
			const Paged = Schema.Struct({ id: Schema.String, size: Schema.Int, cursor: Schema.Int });
			return Admin.Resource('Paged', {
				...rooms,
				schema: Paged,
				title: 'id',
				filters: filters as Array<'size'>
			});
		},
		'The filter cursor of Paged has the name of a part of the address, so give the field another name'
	],
	[
		'an optional choice named with two dots',
		() =>
			Admin.Resource('Sized', {
				...rooms,
				schema: Schema.Struct({
					id: Schema.String,
					size: Schema.NullOr(Schema.Literals(['small', '..']))
				}),
				title: 'id',
				filters: ['size']
			}),
		'Sized has a choice .. in size, and the address needs it for "has a value". Give the choice another name'
	],
	[
		'values for a field that is no filter, with its type lost',
		() => {
			const filterAs: Record<string, Schema.Top> = { start: Schema.Literals(['past']) };
			return Admin.Resource('Bookings', {
				...bookings,
				filters: ['end'],
				filterAs: filterAs as { end: Schema.Top }
			});
		},
		'The field start has values to filter by and is no filter, so add it to filters'
	],
	[
		'a group with a field that is no filter',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				filters: [],
				filterGroups: { Access: ['icom' as never] }
			}),
		'The field icom of Rooms is in a group and is no filter, so add it to filters'
	],
	[
		'a group with a filter that is no yes or no',
		() =>
			Admin.Resource('Rooms', { ...rooms, filters: ['type'], filterGroups: { Access: ['type'] } }),
		'The filter type of Rooms is no yes or no, so it cannot be in a group'
	],
	[
		'a filter in two groups',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				filters: ['icom'],
				filterGroups: { Access: ['icom'], Doors: ['icom'] }
			}),
		'The filter icom of Rooms is in a group twice'
	],
	[
		'a group with the name of a field',
		() =>
			Admin.Resource('Rooms', { ...rooms, filters: ['icom'], filterGroups: { type: ['icom'] } }),
		'A group of filters of Rooms is named type, as one of its fields'
	],
	[
		'a filter by a relation without the query that reads its choices',
		() =>
			Admin.Resource('Bookings', {
				...bookings,
				reads: Struct.omit(bookings.reads, ['choices']),
				filters: ['roomId']
			}),
		'The filter roomId of Bookings is chosen from other records, so the reads of Bookings need the query choices'
	],
	[
		'a filter by tags without the query that reads the words in use',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				schema: Schema.Struct({ id: Schema.String, words: Admin.Tags({ most: 3 }) }),
				title: 'id',
				filters: ['words']
			}),
		'The filter words of Rooms is chosen from other records, so the reads of Rooms need the query choices'
	],
	[
		'a suggestion for an input that a person chooses from other records',
		() =>
			Admin.Resource('Bookings', {
				...bookings,
				create: Admin.Action('Create', {
					command: SubmitBooking,
					right: MayCreate,
					title: 'Create booking',
					given: { bookingId: Admin.NewId },
					suggests: { roomId: () => '1' }
				})
			}),
		'The input roomId of Create is chosen from other records, so the action cannot suggest a value for it'
	],
	[
		'a list whose every sort may be hidden',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				sorts: ['rate'],
				access: { rate: { hidden: () => false } }
			}),
		'Every sort of Rooms has an access rule, so a person may be left without an order. Add a sort that everybody may see, such as id.'
	],
	[
		'a form with a picker and no query for its choices',
		() =>
			Admin.Resource('Bookings', {
				...bookings,
				reads: Struct.omit(Bookings.reads, ['choices'])
			}),
		'The input roomId of Create is chosen from other records, so the reads of Bookings need the query choices'
	],
	[
		'a list that changes a field its update action leaves alone',
		() => Admin.Resource('Bookings', { ...bookings, editInList: ['roomId', 'status'] }),
		'Bookings changes status in its list, and its update action Edit does not ask for it. Take status out of editInList, or let the update action ask for it'
	],
	[
		'a list that changes a field without an update action',
		() => Admin.Resource('Rooms', { ...rooms, editInList: ['capacity'] }),
		'Rooms changes capacity in its list, and it has no update action. Take capacity out of editInList, or let the update action ask for it'
	],
	[
		'a list that changes a field no cell has an editor for',
		() => Admin.Resource('Bookings', { ...bookings, editInList: ['start'] }),
		'Bookings changes start in its list, and a cell has no editor for the kind dateTime. It has one for text, number, money, choice, date, boolean, relation. Take start out of editInList'
	],
	[
		'a field in two sections',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				sections: { Texts: ['title', 'notes'], Prices: ['rate', 'notes'] }
			}),
		'The field notes of Rooms stands in two sections'
	],
	[
		'a section with the address of the fields that no section names',
		() => Admin.Resource('Rooms', { ...rooms, sections: { details: ['notes'] } }),
		'Two sections of Rooms have the address #details. Details holds each field that no section names, so give the others names of their own'
	],
	[
		'two groups with one inner name',
		() => Admin.Action('Move', { command: MoveRoom, right: MayManage, title: '' }),
		'Two inputs of MoveRoom are named street'
	],
	[
		'an input and a group with one name',
		() => Admin.Action('Own', { command: OwnRoom, right: MayManage, title: '' }),
		'Two inputs of OwnRoom are named name'
	]
])('%s is refused when it is declared', (_, declared, mistake) => {
	expect(declared).toThrow(expect.objectContaining({ message: mistake }));
});

test.each<[string, () => unknown]>([
	['a helper that gets the guarded command', () => roomAction(CloseRoom)],
	[
		'a calendar over two times, beside a relation and with values of a choice',
		() =>
			dated({
				beside: 'roomId',
				name: ['note', 'roomId'],
				outlined: { state: ['asked'] },
				where: { state: ['asked', 'agreed'] }
			})
	],
	[
		'a calendar without a relation whose update action asks for both times',
		() => dated({}, { update: moveVisit('start', 'end') })
	],
	['a dashboard over a resource of the panel', () => showing(Overview)],
	[
		'a read chosen from two that carries the right',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				reads: { ...roomReads, list: yes ? RoomPage : Unguarded }
			})
	],
	['guards without types that hold the right', () => guardedAction([ActingPerson, MayManage])],
	[
		'a right whose name the types have lost',
		() => Admin.Action('Run', { command: OnlyA, right: MayA, title: '' })
	],
	[
		'an action with another title',
		() => Admin.Resource('Rooms', { ...rooms, actions: [{ ...Close, title: 'Shut' }] })
	],
	['a typed list of resources that forgets nothing', () => panelOf(everything)],
	[
		'a filtered list that leaves out the missing command',
		() =>
			Admin.Panel('Demo', {
				serves: DemoApi,
				resources: [WithoutRemove],
				leftOut: servedTags('RemoveBooking')
			})
	],
	[
		'one group whose other half the record gives',
		() =>
			Admin.Action('Move', {
				command: MoveRoom,
				right: MayManage,
				title: '',
				on: Schema.Struct({ id: Schema.String, place }),
				given: { from: 'place' }
			})
	],
	['a resource without choices', () => Admin.Resource('Rooms', { ...rooms, reads: roomReads })],
	[
		'a list whose only sort is locked',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				sorts: ['rate'],
				access: { rate: { readOnly: ({ values }) => values.id !== undefined } }
			})
	],
	[
		'a form for a new record with a field that a rule hides once the record has a status',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				create: Write,
				access: { capacity: { hidden: ({ values }) => values.status !== undefined } }
			})
	]
])('%s is accepted', (_, declared) => {
	expect(declared).not.toThrow();
});
