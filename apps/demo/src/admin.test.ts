import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { DemoAdmin } from './admin.ts';
import type { Booking } from './booking.ts';
import { Bookings, Cancel, Confirm, Create, Decline, Edit, Remove } from './bookings/Bookings.ts';
import { AppRoute } from './pages.ts';

const booking: Booking = {
	id: 'b1',
	code: 'BK-1',
	roomId: 'r1',
	personId: 'p1',
	teamId: 't1',
	reason: 'Planning',
	status: 'requested',
	start: 1_000,
	end: 2_000,
	revision: 3
};

const availableFor = (record: Booking) =>
	Object.fromEntries(
		Admin.actionsOf(Bookings).map((action) => [
			action.actionName,
			Admin.stateAvailability(action, record)
		])
	);

const pageOf = (record: Booking) =>
	Admin.screenOf(DemoAdmin, Bookings, {
		on: 'detail',
		person: { id: 'p1', name: '', role: 'office', teamIds: [] },
		values: record,
		available: availableFor(record)
	});

test('two states of one booking yield different screens, and one state yields equal ones', () => {
	const requested = pageOf(booking);
	expect(Equal.equals(requested, pageOf({ ...booking }))).toBe(true);
	expect(Equal.equals(requested, pageOf({ ...booking, status: 'confirmed' }))).toBe(false);
});

test('a screen survives as JSON', () => {
	const codec = Schema.fromJsonString(Admin.Description);
	const page = pageOf(booking);
	const restored = Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(page));
	expect(Equal.equals(restored, page)).toBe(true);
});

test.each([
	['requested', ['Confirm', 'Decline', 'Repeat']],
	['confirmed', ['Finish', 'Cancel', 'Repeat', 'Resend']],
	['declined', ['Confirm']],
	['canceled', ['Confirm']]
] as const)('a %s booking offers its actions, Edit and Remove', (status, main) => {
	const available = availableFor({ ...booking, status });
	const open = Object.keys(available).filter((name) => available[name]?._tag === 'Open');
	expect(open.toSorted()).toEqual(['Create', 'Edit', 'Remove', ...main].toSorted());
});

test('an action asks in a dialog, and one with a long text or a form in the side panel', () => {
	const shapes = [Confirm, Decline, Cancel, Remove, Create, Edit].map((action) =>
		Admin.shapeFor(DemoAdmin, Bookings, action, fieldTypes)
	);
	expect(shapes).toEqual(['dialog', 'panel', 'dialog', 'dialog', 'panel', 'panel']);
	expect(Admin.shapeLines(DemoAdmin, fieldTypes)).toEqual([]);
});

test('the forms to create and to edit a booking ask the same', () => {
	const fieldsOf = (on: Admin.AnyAction) => {
		const screen = Admin.screenOf(DemoAdmin, Bookings, {
			on,
			person: { id: 'p1', name: '', role: 'office', teamIds: [] },
			values: booking
		});
		return screen._tag === 'Screen'
			? screen.fields.map(({ title, access, optional }) => [title, access, optional])
			: [];
	};
	const asked = [
		['Room', 'open', false],
		['Person', 'open', false],
		['Team', 'open', false],
		['Start', 'open', false],
		['End', 'open', false],
		['Code', 'open', true],
		['Reason', 'open', true]
	];
	expect(fieldsOf(Create)).toEqual(asked);
	expect(fieldsOf(Edit)).toEqual(asked);
	expect(fieldsOf(Decline)).toEqual([['Reason', 'open', false]]);
});

test('the command gets what the record gives and what the person typed', () => {
	const { roomId, personId, teamId, start, end } = booking;
	const typed = { personId, teamId, start, end, code: '', reason: '' };
	const inputs = [
		Result.getOrThrow(
			Admin.inputOf(Create, { record: undefined, typed: { roomId, ...typed }, newId: 'n1' })
		),
		Result.getOrThrow(Admin.inputOf(Edit, { record: booking, typed: { end: 3_000 }, newId: 'n1' })),
		Result.getOrThrow(
			Admin.inputOf(Decline, { record: booking, typed: { message: 'Closed' }, newId: 'n1' })
		)
	];
	expect(inputs).toEqual([
		{ bookingId: 'n1', roomId, ...typed },
		{ bookingId: 'b1', roomId, revision: 3, changes: { end: 3_000 } },
		{ bookingId: 'b1', roomId, message: 'Closed' }
	]);
	const refused = Admin.inputOf(Decline, {
		record: booking,
		typed: { message: '' },
		newId: 'n1'
	});
	expect(Result.isFailure(refused)).toBe(true);
});

test('typed values the command refuses are named by their input, also inside a group', () => {
	const refusedIn = (
		result: Result.Result<unknown, Schema.SchemaError>,
		action: Admin.AnyAction
	) =>
		Result.isFailure(result)
			? Admin.refusedInputs(action, result.failure).map(({ input }) => input)
			: [];
	const from = { record: booking, newId: 'n1' };
	const { roomId, personId, teamId, end } = booking;
	const typed = { roomId, personId, teamId, start: Number.NaN, end, code: ' x' };
	const create = Admin.inputOf(Create, { ...from, record: undefined, typed });
	expect(refusedIn(create, Create)).toEqual(['start', 'code', 'reason']);
	const edit = Admin.inputOf(Edit, { ...from, typed: { start: 1_000, end: Number.NaN } });
	expect(refusedIn(edit, Edit)).toEqual(['end']);
	const odd = { ...booking, revision: 0.5 };
	const given = Admin.inputOf(Edit, { ...from, record: odd, typed: { end: 3_000 } });
	expect(Result.isFailure(given)).toBe(true);
	expect(refusedIn(given, Edit)).toEqual([]);
});

test('a refusal stands at the inputs it is about, and one without a text still says what happened', () => {
	expect(Admin.refusalText(Create, { _tag: 'CodeTaken' })).toEqual({
		at: ['code'],
		text: 'Another booking has this code.'
	});
	expect(Admin.refusalText(Remove, { _tag: 'StatusRefused' })).toEqual({
		at: [],
		text: 'Status refused'
	});
});

test.each([
	'',
	'search=amber+studio',
	'status=confirmed&page_size=50',
	'sort=end.desc',
	'page=3&cursor=1800000000000%3Ab7',
	'page=abc&page_size=7&sort=name.up&status=x&color=red'
])('the address "%s" means what it means today', (query) => {
	const route = Option.getOrThrow(AppRoute.parse(`/bookings?${query}`));
	if (route._tag !== 'Bookings') throw new Error(route._tag);
	const address = Admin.decodeAddress(Bookings, query);
	expect(address).toEqual(route.search);
	const [, printed = ''] = AppRoute.print(route).split('?');
	expect(Admin.encodeAddress(Bookings, address)).toBe(printed);
});
