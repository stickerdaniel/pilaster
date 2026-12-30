import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';
import {
	CalendarDaysIcon,
	DoorOpenIcon,
	FileTextIcon,
	ListIcon,
	MapPinIcon,
	Table2Icon,
	WrenchIcon
} from '#repo/components';
import * as Admin from '#repo/core';
import {
	MOST_PINS,
	PanelSource,
	pinsAfter,
	type AnyPanel,
	type AnyResource,
	type PanelSources
} from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { personWith } from '../ChoosePerson.ts';
import { readsWith, sourceOf } from './street.ts';

export const SMALL = {
	Spaces: ['Rooms', 'Locations'],
	Upkeep: ['Repairs', 'Cleanings', 'Inspections'],
	Access: ['Keys']
};

export const WHOLE = {
	Spaces: 'Rooms, Desks, Phone booths, Locations, Floors, Equipment, Closures, Room types',
	Bookings:
		'Bookings, Desk bookings, Repeats, Waiting list, Check-ins, Cancellations, Booking rules, Calendar links',
	Upkeep:
		'Repairs, Cleanings, Inspections, Suppliers, Spare parts, Meters, Safety checks, Waste pickups, Plants',
	Access: 'Keys, Key handouts, Door codes, Doors, Visitors, Lockers, Access cards, Alarm log',
	People: 'People, Teams, Invitations, Roles, Absences, Skills, Emergency contacts, Mentors',
	Contracts: 'Contracts, Plans, Price lists, Discount codes, Terminations, Deposits, Templates',
	Coins: 'Transactions, Coin packs, Vouchers, Refunds, Balances, Coin rules',
	Billing: 'Invoices, Payments, Reminders, Tax rates, Bank accounts, Credit notes, Cost centers',
	Events: 'Events, Speakers, Tickets, Guest lists, Catering orders, Sponsors, Event series',
	Print: 'Print jobs, Printers, Paper stock, Print prices, Scan jobs',
	Post: 'Parcels, Letters, Mailboxes, Couriers, Forwardings, Pickups',
	Kitchen: 'Coffee machines, Orders, Stock, Drinks, Snack boxes, Fridges',
	Network: 'Networks, Wi-Fi codes, Devices, Outages, Phone numbers',
	System: 'Audit log, Emails, Webhooks, API tokens, Imports'
};
const PINNED = ['Bookings', 'Rooms', 'Repairs', 'People', 'Parcels'];
const LOCKED = ['People', 'Audit log'];
const ALSO_CALLED: Readonly<Record<string, readonly string[]>> = {
	'Door codes': ['PIN', 'Key pad'],
	Invoices: ['Bills']
};

const ICONS = {
	Rooms: DoorOpenIcon,
	'Floor plan': MapPinIcon,
	Locations: MapPinIcon,
	Repairs: WrenchIcon,
	Cleanings: ListIcon,
	Inspections: FileTextIcon,
	Bookings: CalendarDaysIcon
};

const Thing = Schema.Struct({ id: Schema.String, name: Schema.String });
const Task = Schema.Struct({ ...Thing.fields, state: Schema.Literals(['open', 'done']) });
const Row = Schema.Struct({
	...Thing.fields,
	thingId: Schema.String.pipe(Admin.refersTo(() => Thing))
});
const { list, total, lastPage } = readsWith(MayOpenRooms);

const lens = {
	schema: Row,
	reads: { list, total, lastPage },
	record: { of: Thing, by: 'thingId' },
	list: ['name'],
	sort: { by: 'name' }
} as const;

class DueThisWeek extends Admin.Lens('DueThisWeek', lens) {}
class CleaningsDue extends Admin.Lens('CleaningsDue', { ...lens, title: 'Due this week' }) {}
class WaitingForAnOffer extends Admin.Lens('WaitingForAnOffer', lens) {}
class CountedOffers extends Admin.Lens('WaitingForAnOffer', { ...lens, waits: true }) {}

export const nameOf = (title: string) =>
	title
		.split(/[^a-zA-Z]+/)
		.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1))
		.join('');
const RIGHTS = new Map(LOCKED.map((title) => [nameOf(title), MayChangeRooms]));

type Asked = { readonly filters: Readonly<Record<string, readonly unknown[]>> };

export interface Kept {
	readonly get: (person: string) => readonly string[] | null;
	readonly set: (person: string, pins: readonly string[]) => void;
	readonly inputOf: (commandId: string) => string | undefined;
	readonly take: (commandId: string, input: string) => void;
}

export const deskIn = (person: string, { get, set, inputOf, take }: Kept) =>
	({
		arrange: (id, changes, commandId) =>
			Effect.suspend(() => {
				const input = JSON.stringify([id, changes]);
				const before = inputOf(commandId);
				if (before !== undefined)
					return before === input ? Effect.void : Effect.fail({ _tag: 'CommandIdReused' });
				const held = get(id);
				const pins = changes.reduce<readonly string[] | null>(pinsAfter, held) ?? [];
				if (pins.length > MOST_PINS && pins.length > (held?.length ?? 0))
					return Effect.fail({ _tag: 'Rejected' });
				set(id, pins);
				take(commandId, input);
				return Effect.void;
			}),
		pulse: ({ desk }) =>
			Effect.sync(() => {
				const mayOpen = holds(personWith(person));
				const pins =
					get(person)?.filter((entry) => {
						const right = RIGHTS.get(entry.split('/')[0] ?? '');
						return !right || mayOpen(right);
					}) ?? null;
				const revision = JSON.stringify(pins);
				return { runs: [], desk: revision === desk ? null : { revision, pins, views: [] } };
			})
	}) satisfies Pick<PanelSources, 'arrange' | 'pulse'>;

const FloorPlan = Html.component({
	name: 'FloorPlan',
	model: Schema.Null,
	message: Schema.Never
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) => h.p.children('Three floors.')
});

const rows = ['Heating stays cold', 'Lock sticks', 'Window does not close'].map((name, index) => ({
	id: String(index),
	name,
	state: 'open'
}));

export const houseWith = (
	groups: Readonly<Record<string, string | readonly string[]>>,
	desk?: Pick<PanelSources, 'arrange' | 'pulse' | 'counted' | 'runs'>,
	{
		pinned = PINNED,
		twins = false,
		outOfMenu = [],
		waits = [],
		totals = {}
	}: {
		readonly pinned?: readonly string[];
		readonly twins?: boolean;
		readonly outOfMenu?: readonly string[];
		readonly waits?: readonly string[];
		readonly totals?: Readonly<Record<string, (asked: Asked) => number>>;
	} = {}
) => {
	const isWhole = groups === WHOLE;
	const resources = Object.entries(groups).flatMap(([group, titles]) =>
		(typeof titles === 'string' ? titles.split(', ') : titles).map((title) => {
			const right = (isWhole && RIGHTS.get(nameOf(title))) || MayOpenRooms;
			const noun = title
				.replace(/ twin$/, '')
				.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
			return Admin.Resource(nameOf(title), {
				schema: waits.includes(title) ? Task : Thing,
				right,
				pinned: isWhole && pinned.includes(title),
				inMenu: !outOfMenu.includes(title),
				...(waits.includes(title) && ({ filters: ['state'], waits: { state: 'open' } } as object)),
				alsoCalled: ALSO_CALLED[title] ?? [],
				reads: readsWith(right),
				title: 'name',
				noun: { one: noun, other: noun },
				group,
				lenses: [
					...(title === 'Repairs'
						? [DueThisWeek, waits.includes('Offers') ? CountedOffers : WaitingForAnOffer]
						: []),
					...(twins && title === 'Cleanings' ? [CleaningsDue] : [])
				]
			}) as unknown as AnyResource;
		})
	);
	const Plan = Admin.Page('FloorPlan', { title: 'Floor plan', group: 'Spaces' });
	const panel = Admin.Panel('HouseAdmin', {
		serves: { commands: [] },
		resources,
		pages: [Plan]
	} as never) as unknown as AnyPanel;
	const source = sourceOf('House', rows, []);
	const lensSource = {
		list: () =>
			Effect.succeed({
				entries: rows.map((row) => ({
					record: { ...row, thingId: row.id },
					labels: { thingId: row.name },
					available: {}
				})),
				previous: null,
				before: null,
				next: null
			}),
		total: (asked: Asked) => Effect.sync(() => totals['Offers']?.(asked) ?? rows.length),
		lastPage: () => Effect.succeed(null)
	};
	const layers = [
		...(desk ? [Layer.succeed(PanelSource, desk)] : []),
		Layer.succeed(DueThisWeek.Source, lensSource as never),
		Layer.succeed(WaitingForAnOffer.Source, lensSource as never),
		...(twins ? [Layer.succeed(CleaningsDue.Source, lensSource as never)] : []),
		...resources.map((resource) =>
			Layer.succeed(
				queriesOf(resource).Source as never,
				{
					...source,
					total: (asked: Asked) =>
						totals[resource.resourceName]
							? Effect.sync(() => totals[resource.resourceName]?.(asked))
							: source.total()
				} as never
			)
		)
	];
	const icons = new Map<string, unknown>(
		Object.entries(ICONS).map(([title, icon]) => [nameOf(title), icon])
	);
	const [first, ...others] = layers as unknown as [
		Layer.Layer<never>,
		...Array<Layer.Layer<never>>
	];
	return pagesOf(panel, {
		title: 'Pilaster admin',
		fieldTypes,
		sources: Layer.mergeAll(first, ...others),
		person: personWith,
		holds,
		account: ({ name }: { readonly name: string }) => ({ name, detail: 'Northwharf' }),
		views: {
			...Object.fromEntries(
				resources.map(({ resourceName }) => [
					resourceName,
					{ icon: icons.get(resourceName) ?? Table2Icon }
				])
			),
			FloorPlan: { icon: MapPinIcon, page: FloorPlan }
		}
	} as never);
};
