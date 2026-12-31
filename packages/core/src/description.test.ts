import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, Items, Lending, Loans, MayEnter, reads } from './testing/loans.ts';

const staff = { staff: true };
const guest = { staff: false };

test.each([
	['a guest', guest, 'open', 'hidden'],
	['a guest', guest, 'returned', 'hidden'],
	['a member of staff', staff, 'open', 'open'],
	['a member of staff', staff, 'returned', 'readOnly']
] as const)('for %s the fee of a loan is right by its state', (_, person, state, access) => {
	expect(Admin.accessOf(Loans, 'fee', { person, values: { state } })).toBe(access);
});

test('a field without a rule is open', () => {
	expect(Admin.accessOf(Loans, 'note', { person: guest, values: {} })).toBe('open');
});

const form = (person: typeof staff, state: 'open' | 'returned', choices = {}) => {
	const screen = Admin.screenOf(Lending, Loans, {
		on: Loans.create,
		person,
		values: { state },
		choices
	});
	return screen._tag === 'Screen' ? screen.fields : [];
};

test('a form shows its inputs with what the schema says about them', () => {
	const input = { placement: 'main', access: 'open', optional: false, sortable: false };
	const plain = { ...input, relation: null, choices: [], allChoices: true };
	const itemId = {
		entries: [
			{ id: '1', label: 'Drill' },
			{ id: '2', label: 'Ladder' }
		],
		complete: false
	};
	expect(form(staff, 'open', { itemId })).toEqual([
		{
			...input,
			id: 'itemId',
			title: 'Item',
			kind: 'relation',
			relation: 'Items',
			choices: ['1', '2'],
			allChoices: false
		},
		{ ...plain, id: 'copies', title: 'Copies', kind: 'number' },
		{ ...plain, id: 'fee', title: 'Late fee', kind: 'money', placement: 'Costs', optional: true },
		{ ...plain, id: 'note', title: 'Note', kind: 'text' }
	]);
});

test('a form follows the person and the typed values', () => {
	const fee = (person: typeof staff, state: 'open' | 'returned') =>
		form(person, state).find(({ id }) => id === 'fee')?.access;
	expect([fee(guest, 'open'), fee(staff, 'open'), fee(staff, 'returned')]).toEqual([
		undefined,
		'open',
		'readOnly'
	]);
});

test('a form with sections names its groups in their order, without a group that is hidden', () => {
	const groupsFor = (person: typeof staff) => {
		const values = { state: 'open' } as const;
		const screen = Admin.screenOf(Lending, Loans, { on: Loans.create, person, values });
		return screen._tag === 'Screen' ? screen.groups : [];
	};
	expect([groupsFor(staff), groupsFor(guest)]).toEqual([['main', 'Costs'], undefined]);
});

test('a field that the source holds back is on no screen, whatever its rule says', () => {
	const asked = { person: staff, values: { state: 'open' } } as const;
	const idsOn = (on: 'list' | 'detail' | typeof Loans.create, withheld?: readonly string[]) => {
		const screen = Admin.screenOf(Lending, Loans, { ...asked, on, withheld });
		return screen._tag === 'Screen' ? screen.fields.map(({ id }) => id) : [];
	};
	for (const on of ['list', 'detail', Loans.create] as const)
		expect(idsOn(on, ['fee'])).toEqual(idsOn(on).filter((id) => id !== 'fee'));
	expect(idsOn('detail')).toContain('fee');
});

test('a list says which records it holds, and a form holds none', () => {
	const records = { ids: ['2', '1'], all: true, sort: { by: 'copies', descending: true } };
	const asked = { person: staff, values: {}, records };
	const screens = ['list' as const, Loans.create].map((on) =>
		Admin.screenOf(Lending, Loans, { ...asked, on })
	);
	expect(screens).toMatchObject([{ records }, { records: null }]);
});

test('the page of a record names its lists with the columns that the person sees', () => {
	const listsFor = (person: typeof staff, more: object = {}) => {
		const values = { id: '1', name: 'Drill' };
		const screen = Admin.screenOf(Lending, Items, { on: 'detail', person, values, ...more });
		return screen._tag === 'Screen' ? screen.lists : [];
	};
	const loans = { name: 'loans', resource: 'Loans', through: 'itemId' };
	const everyone = ['id', 'state', 'copies', 'urgent', 'note'];
	expect(listsFor(guest)).toEqual([{ ...loans, fields: everyone }]);
	expect(listsFor(staff)[0]?.fields.toSorted()).toEqual([...everyone, 'fee'].toSorted());
	expect(listsFor(staff, { lists: [] })).toEqual([]);
});

test('an action the source says nothing about is absent', () => {
	const screen = Admin.screenOf(Lending, Loans, { on: 'list', person: staff, values: {} });
	expect(screen).toMatchObject({ actions: [{ name: 'Lend', availability: 'absent' }] });
});

const Event = Admin.keepUse(
	Schema.Struct({
		id: Schema.String,
		tickets: Schema.NullOr(Schema.Literals(['free', 'sold'])),
		price: Schema.NullOr(Schema.Int),
		place: Schema.Literals(['house', 'lake'])
	}),
	{
		when: {
			price: { while: { tickets: ['sold'] }, needed: true },
			place: { while: { tickets: ['sold'] }, else: 'house' }
		},
		derives: {}
	}
);
const Events = Admin.Resource('Events', {
	schema: Event,
	right: MayEnter,
	reads,
	title: 'id',
	create: Admin.Action('Plan', {
		command: command('PlanEvent', {
			eventId: Schema.String,
			...Struct.omit(Event.fields, ['id']),
			place: Schema.optionalKey(Event.fields.place)
		}),
		right: MayEnter,
		title: 'Plan event',
		given: { eventId: Admin.NewId }
	})
});
const Planning = Admin.Panel('Planning', {
	serves: { commands: [Events.create.command] },
	resources: [Events]
});

test.each([
	['a form without a choice yet', 'form', {}, undefined],
	['a form for a free event', 'form', { tickets: 'free' }, undefined],
	['a form for a free event with a leftover', 'form', { tickets: 'free', price: 5 }, undefined],
	['a form for sold tickets', 'form', { tickets: 'sold' }, false],
	['the page of a free event', 'detail', { tickets: 'free', price: null }, undefined],
	['the page of a free event with a leftover', 'detail', { tickets: 'free', price: 5 }, false],
	['the page of an event for sale', 'detail', { tickets: 'sold', price: null }, false],
	['a list', 'list', {}, false]
] as const)('%s has a price only while it is in use', (_, on, values, optional) => {
	const screen = Admin.screenOf(Planning, Events, {
		on: on === 'form' ? Events.create : on,
		person: staff,
		values
	});
	const price = screen._tag === 'Screen' && screen.fields.find(({ id }) => id === 'price');
	expect(price && price.optional).toBe(optional);
});

test.each([
	['a form for a free event', 'free', undefined],
	['a form for sold tickets', 'sold', false]
] as const)(
	'%s asks for a place with a fixed value only while it is in use',
	(_, tickets, optional) => {
		const screen = Admin.screenOf(Planning, Events, {
			on: Events.create,
			person: staff,
			values: { tickets }
		});
		const place = screen._tag === 'Screen' && screen.fields.find(({ id }) => id === 'place');
		expect(place && place.optional).toBe(optional);
	}
);
