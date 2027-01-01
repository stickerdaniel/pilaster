import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { Locator } from 'effect/ui/testing';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { CurrentPerson, holds, MayOpenRooms } from '../acting.ts';
import { visit } from './app.ts';
import { readsWith, sourceOf } from './street.ts';

const Ticket = Schema.Struct({ id: Schema.String, name: Schema.String });
type Ticket = typeof Ticket.Type;

class AddTicket extends Domain.Command('AddTicket', {
	middleware: [MayOpenRooms],
	input: { id: Schema.String, name: Schema.NonEmptyString },
	reply: { ticket: Ticket }
}) {}

const panelOf = (shape: Admin.Shape) => {
	const Create = Admin.Action('Create', {
		command: AddTicket,
		right: MayOpenRooms,
		title: 'Create ticket',
		given: { id: Admin.NewId },
		saves: ({ ticket }) => ticket,
		shape
	});
	const Tickets = Admin.Resource('Tickets', {
		schema: Ticket,
		right: MayOpenRooms,
		reads: readsWith(MayOpenRooms),
		title: 'name',
		create: Create
	});
	const Panel = Admin.Panel('TicketAdmin', {
		serves: { commands: [AddTicket] },
		resources: [Tickets]
	});
	return { Tickets, Panel };
};

export const openTickets = Effect.fn(function* (
	url: string,
	{ shape, isHidden = false }: { readonly shape: Admin.Shape; readonly isHidden?: boolean }
) {
	const { Tickets, Panel } = panelOf(shape);
	const records = new Map<string, Ticket>([['oak', { id: 'oak', name: 'Oak' }]]);
	const hidden = new Set<string>();
	const reads = Latch.makeUnsafe(true);
	const failing = new Set<string>();
	const seen = () => [...records.values()].filter(({ id }) => !hidden.has(id));
	const rowOf = (record: Ticket) => ({ record, labels: {}, available: {} });
	const tickets = {
		...sourceOf<Ticket>('Tickets', [], []),
		list: () => Effect.sync(() => ({ entries: seen().map(rowOf), previous: null, next: null })),
		total: () => Effect.sync(() => seen().length),
		get: (id: string) =>
			Effect.flatMap(Latch.await(reads), () =>
				failing.has(id)
					? Effect.fail({ _tag: 'Unknown' as const })
					: Effect.succeed(
							Option.map(
								Option.fromUndefinedOr(seen().find((ticket) => ticket.id === id)),
								(record) => ({ ...rowOf(record), removed: false, history: [] })
							)
						)
			),
		available: Effect.succeed({ Create: { _tag: 'Open' } }),
		run: (_: unknown, { name }: Pick<Ticket, 'name'>) =>
			Effect.sync(() => {
				const ticket = { id: name.toLowerCase(), name };
				records.set(ticket.id, ticket);
				if (isHidden) hidden.add(ticket.id);
				return { reply: { ticket }, commits: [] };
			})
	};
	const views = pagesOf(Panel, {
		title: 'Tickets',
		fieldTypes,
		sources: Layer.succeed(queriesOf(Tickets).Source, tickets as never),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: '' })
	});
	const session = yield* visit('', { url, person: '1', views, measured: true });
	yield* session.answered;
	return {
		session,
		reads,
		failing,
		names: () => [...records.values()].map(({ name }) => name),
		address: () => session.history.current().url,
		visits: () => session.history.entries(),
		press: (target: Locator.Locator) => Effect.andThen(session.click(target), session.answered),
		back: Effect.andThen(
			Effect.sync(() => session.history.go(-1)),
			session.answered
		)
	};
});
