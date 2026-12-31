import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { personWith } from '../ChoosePerson.ts';
import { button, surface, visit } from './app.ts';
import { readsWith, sourceOf } from './street.ts';

const OFFICE = '1';
export const RECEPTION = '10';

const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });
const at = (hour: number) => new Date(2027, 0, 6, hour).getTime();

const Order = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	state: Schema.Literals(['open', 'closed']),
	start: time,
	end: time
});
type Order = typeof Order.Type;
const Vault = Schema.Struct({ id: Schema.String, name: Schema.String });

const reply = { to: Schema.Unknown };
const input = { id: Schema.String };
const middleware = [MayOpenRooms] as const;

class AddOrder extends Domain.Command('AddOrder', {
	middleware,
	input: { ...input, name: Schema.NonEmptyString, start: time, end: time },
	reply
}) {}
class RenameOrder extends Domain.Command('RenameOrder', {
	middleware,
	input: { ...input, name: Schema.NonEmptyString, start: time, end: time },
	reply
}) {}
class RepeatOrder extends Domain.Command('RepeatOrder', { middleware, input, reply }) {}
class PrintOrder extends Domain.Command('PrintOrder', { middleware, input, reply }) {}
class MergeOrder extends Domain.Command('MergeOrder', { middleware, input, reply }) {}
class CloseOrder extends Domain.Command('CloseOrder', { middleware, input, reply }) {}
class ReopenOrder extends Domain.Command('ReopenOrder', { middleware, input, reply }) {}

const shared = {
	right: MayOpenRooms,
	opens: ({ to }: { readonly to: unknown }) => to as Admin.OpenedAfter | undefined
};
const onOrder = { ...shared, on: Order, given: { id: 'id' } } as const;

class Create extends Admin.Action('Create', {
	...shared,
	command: AddOrder,
	title: 'Create order',
	given: { id: Admin.NewId }
}) {}
class Edit extends Admin.Action('Edit', {
	...onOrder,
	opens: undefined,
	command: RenameOrder,
	title: 'Edit',
	submit: 'Save'
}) {}
class Repeat extends Admin.Action('Repeat', {
	...onOrder,
	command: RepeatOrder,
	title: 'Repeat',
	submit: 'Repeat order',
	done: 'repeated'
}) {}
class Print extends Admin.Action('Print', {
	...onOrder,
	command: PrintOrder,
	title: 'Print',
	ask: false,
	done: 'printed'
}) {}
class Merge extends Admin.Action('Merge', {
	...onOrder,
	command: MergeOrder,
	title: 'Merge',
	submit: 'Merge order',
	removes: true
}) {}
class Close extends Admin.Action('Close', {
	...onOrder,
	command: CloseOrder,
	title: 'Close it',
	ask: false,
	when: { state: ['open'] },
	sets: { state: 'closed' },
	undoneBy: ReopenOrder
}) {}
class Reopen extends Admin.Action('Reopen', {
	...onOrder,
	command: ReopenOrder,
	title: 'Reopen',
	ask: false,
	when: { state: ['closed'] },
	sets: { state: 'open' }
}) {}
const Late = {
	kind: 'Lens' as const,
	lensId: 'Late',
	has: {},
	title: 'Late',
	help: undefined,
	right: undefined,
	where: () => ({ state: 'open' }),
	list: undefined,
	sort: undefined,
	filters: [],
	actions: undefined,
	waits: false
};

class Orders extends Admin.Resource('Orders', {
	schema: Order,
	right: MayOpenRooms,
	reads: readsWith(MayOpenRooms),
	title: 'name',
	search: ['name'],
	filters: ['state'],
	calendar: { start: 'start', end: 'end' },
	create: Create,
	update: Edit,
	actions: [Repeat, Print, Merge, Close, Reopen],
	lenses: [Late as never]
}) {}
class Vaults extends Admin.Resource('Vaults', {
	schema: Vault,
	right: MayChangeRooms,
	reads: readsWith(MayChangeRooms),
	title: 'name'
}) {}
class Rules extends Admin.Page('Rules') {}
class Safety extends Admin.Page('Safety', { right: MayChangeRooms }) {}
class OrderAdmin extends Admin.Panel('OrderAdmin', {
	serves: {
		commands: [AddOrder, RenameOrder, RepeatOrder, PrintOrder, MergeOrder, CloseOrder, ReopenOrder]
	},
	resources: [Orders, Vaults],
	pages: [Rules, Safety]
}) {}

const Text = Html.component({ name: 'Text', model: Schema.Null, message: Schema.Never }).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) => h.p.children('Quiet from ten.')
});

const Open = { _tag: 'Open' } as const;
const order = (id: string, name: string): Order => ({
	id,
	name,
	state: 'open',
	start: at(9),
	end: at(10)
});

type Refused = 'Denied' | 'Unknown';
interface Asked {
	readonly start?: readonly [{ readonly to: number }];
	readonly end?: readonly [{ readonly from: number }];
}
const isIn =
	({ start, end }: Asked) =>
	(order: Order) =>
		(!start || order.start <= start[0].to) && (!end || order.end >= end[0].from);

const gate = () => {
	let held: { readonly caught: () => void; readonly late: Promise<void> } | undefined;
	return {
		pass: Effect.promise(async () => {
			held?.caught();
			await held?.late;
		}),
		hold: () => {
			const [caught, late] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
			held = { caught: caught.resolve, late: late.promise };
			return {
				caught: Effect.promise(() => caught.promise),
				release: Effect.sync(() => late.resolve())
			};
		}
	};
};

export const openOrders = Effect.fn(function* (
	url: string,
	{ to, person = OFFICE }: { readonly to?: unknown; readonly person?: string } = {}
) {
	const records = new Map(
		[order('oak', 'Oak'), order('elm', 'Elm')].map((each) => [each.id, each])
	);
	const ran: string[] = [];
	const failing = new Map<string, Refused>();
	const reads = gate();
	const runs = gate();
	const availableFor = ({ state }: Order) => ({
		Edit: Open,
		Repeat: Open,
		Print: Open,
		Merge: Open,
		[state === 'open' ? 'Close' : 'Reopen']: Open
	});
	const rowOf = (record: Order) => ({ record, labels: {}, available: availableFor(record) });
	const orders = {
		...sourceOf<Order>('Orders', [], []),
		list: ({ filters }: { readonly filters: Asked }) =>
			Effect.sync(() => ({
				entries: [...records.values()].filter(isIn(filters)).map(rowOf),
				previous: null,
				next: null
			})),
		total: () => Effect.sync(() => records.size),
		get: (id: string) =>
			Effect.gen(function* () {
				if (id === 'elm') yield* reads.pass;
				const failure = failing.get(id);
				if (failure) return yield* Effect.fail({ _tag: failure, rights: [], error: {} });
				return Option.map(Option.fromUndefinedOr(records.get(id)), (record) => ({
					...rowOf(record),
					removed: false,
					history: []
				}));
			}),
		available: Effect.succeed({ Create: Open }),
		run: ({ actionName }: { readonly actionName: string }, sent: Partial<Order>) =>
			Effect.map(runs.pass, () => {
				ran.push(actionName);
				const { id = '' } = sent;
				const found = records.get(id);
				if (actionName === 'Create') records.set(id, { ...order(id, ''), ...sent });
				if (actionName === 'Merge') records.delete(id);
				if (found && actionName === 'Close') records.set(id, { ...found, state: 'closed' });
				if (found && actionName === 'Reopen') records.set(id, { ...found, state: 'open' });
				const made = records.get('elm');
				if (made && actionName === 'Reopen')
					records.set('elm', { ...made, name: 'Elm, withdrawn' });
				return { reply: { to }, commits: [] };
			})
	};
	const views = pagesOf(OrderAdmin, {
		title: 'Orders',
		fieldTypes,
		sources: Layer.mergeAll(
			Layer.succeed(queriesOf(Orders).Source, orders as never),
			Layer.succeed(
				queriesOf(Vaults).Source,
				sourceOf('Vaults', [{ id: 'gold', name: 'Gold' }], []) as never
			)
		),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: '' }),
		views: { Rules: { page: Text }, Safety: { page: Text } }
	});
	const session = yield* visit('', { url, person, views, measured: true });
	yield* session.answered;
	const press = (target: Locator.Locator) =>
		Effect.andThen(session.click(target), session.answered);
	return {
		session,
		ran,
		failing,
		press,
		address: () => session.history.current().url,
		back: Effect.andThen(
			Effect.sync(() => session.history.go(-1)),
			session.answered
		),
		pressInMenu: (name: string) =>
			Effect.andThen(
				session.click(button('Actions for Oak')),
				press(HtmlLocator.role('menuitem', { name }))
			),
		submit: (name: string) => press(Locator.inside(surface, button(name))),
		holdElm: reads.hold,
		holdRuns: runs.hold
	};
});

export const heading = HtmlLocator.role('heading', { level: 1 });
export const toast = Locator.and(
	Locator.attr('data-slot', 'toast'),
	Locator.not(Locator.attr('data-ending-style'))
);
