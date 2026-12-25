import * as Domain from '@alchemy.run/domain';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { connect } from '#repo/source-domain';
import { ActingPerson } from './acting.ts';
import { Booking, RemoveBooking } from './booking.ts';
import { Bookings, Cancel, Confirm, Create, Decline, Edit, Remove } from './bookings/Bookings.ts';
import { Demo } from './demo.ts';
import { Room } from './directory.ts';
import { BookingApi as DemoApi } from './testing/booking-api.ts';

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
class RoomLastPage extends Domain.Query('RoomLastPage', { middleware: [MayList] }) {}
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
const Total = Admin.Metric('Rooms', { title: 'Rooms', read: RoomCount, right: MayList });
class TotalClass extends Admin.Metric('Rooms', {
	title: 'Rooms',
	read: RoomCount,
	right: MayList
}) {}
const Rooms = Admin.Resource('Rooms', rooms);
const WithoutRemove = Admin.Resource('Bookings', {
	...bookings,
	actions: [Confirm, Decline, Cancel]
});

const roomAction = (command: typeof CloseRoom | typeof OpenRoom) =>
	Admin.Action('Close', { command, right: MayManage, title: 'Close' });
const roomMetric = (read: typeof RoomCount | typeof Unguarded) =>
	Admin.Metric('Rooms', { title: 'Rooms', read, right: MayList });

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
const written = { command: WriteRoom, right: MayManage, title: 'Write' } as const;
const Rewrite = Admin.Action('Rewrite', { ...written, on: Room, given: { roomId: 'id' } });
const Write = Admin.Action('Write', { ...written, given: { roomId: Admin.CommandId } });
type RoomRule = (viewed: {
	readonly person: { readonly role: string };
	readonly values: Partial<Room>;
}) => Admin.Access;
const ruled = (field: 'capacity' | 'rate', rule: RoomRule, form: object) =>
	Admin.Resource('Rooms', { ...rooms, ...form, access: { [field]: rule } });
const nobodySends = (action: string, field: string) =>
	`${action} needs the input ${field}, and the access rule of Rooms hides it from everybody, so nobody could send it. Make the input optional in WriteRoom, or change the rule.`;

const panelOf = (resources: readonly Admin.AnyResource[]) =>
	Admin.Panel('Demo', { serves: DemoApi, resources });
const everything: readonly Admin.AnyResource[] = [Bookings, Rooms];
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

test.each<[string, () => unknown, string]>([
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
		'a query for the actions without a record that the list right does not guard',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				reads: { ...roomReads, available: yes ? RoomRecord : RoomCount }
			}),
		'RoomRecord does not carry the right Demo/MayList'
	],
	[
		'a metric that reads one of two',
		() => roomMetric(Unguarded),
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
		'a metric with another read',
		() => Admin.Resource('Rooms', { ...rooms, metrics: [{ ...Total, read: Unguarded }] }),
		'Unguarded does not carry the right Demo/MayList'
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
		() => Admin.Resource('Rooms', { ...rooms, metrics: [{ ...TotalClass, title: 'All' }] }),
		'A metric of Rooms is no metric. A spread copies nothing from a class, so declare it with Admin.Metric.'
	],
	[
		'the spread of a metric class with a new name, read and right',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				metrics: [{ ...TotalClass, metricName: 'All', read: RoomCount, right: MayList }]
			}),
		'A metric of Rooms is no metric. A spread copies nothing from a class, so declare it with Admin.Metric.'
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
						actions: [Confirm, Decline, Cancel, Remove]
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
		'Decline runs DeclineBooking, which the Api does not serve'
	],
	[
		'a source whose Api does not serve every query',
		() => connect(yes ? TwoQueries : DemoApi).source(Bookings, {} as never),
		['BookingCount', 'BookingLastPage', 'BookingActions', 'BookingOptions']
			.map((query) => `TwoQueries does not serve ${query}`)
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
		'The filter cursor has the name of a part of the address, so give the field another name'
	],
	[
		'a list whose every sort may be hidden',
		() =>
			Admin.Resource('Rooms', {
				...rooms,
				sorts: ['rate'],
				access: { rate: () => 'open' as const }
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
		'a form that needs a field hidden from everybody',
		() => ruled('capacity', () => 'hidden', { update: Rewrite }),
		nobodySends('Rewrite', 'capacity')
	],
	[
		'a form that would empty a field hidden from everybody',
		() => ruled('rate', () => 'hidden', { update: Rewrite }),
		nobodySends('Rewrite', 'rate')
	],
	[
		'a form that needs a field hidden in every state of the record',
		() =>
			ruled(
				'capacity',
				({ values: { status } }) => (status === 'open' || status === 'closed' ? 'hidden' : 'open'),
				{ create: Write }
			),
		nobodySends('Write', 'capacity')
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
	['a metric helper that gets the guarded read', () => roomMetric(RoomCount)],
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
		'a form that needs a field hidden from some persons',
		() =>
			ruled('capacity', ({ person }) => (person.role === 'office' ? 'open' : 'hidden'), {
				update: Rewrite
			})
	],
	[
		'a form that needs a field hidden from whoever has no role',
		() =>
			ruled(
				'capacity',
				({ person }) => {
					try {
						return person.role === 'office' ? 'open' : 'hidden';
					} catch {
						return 'hidden';
					}
				},
				{ update: Rewrite }
			)
	],
	[
		'a form that needs a field hidden in some records',
		() =>
			ruled('capacity', ({ values }) => (values.status === 'open' ? 'open' : 'hidden'), {
				update: Rewrite
			})
	],
	[
		'a form for a new record that may leave a hidden field empty',
		() => ruled('rate', () => 'hidden', { create: Write })
	]
])('%s is accepted', (_, declared) => {
	expect(declared).not.toThrow();
});
