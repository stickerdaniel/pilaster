import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { AccountRecord } from '../accounts/Accounts.ts';
import { Booking } from '../booking.ts';
import { ChecklistRecord } from '../checklists/Checklists.ts';
import { Person, Team } from '../directory.ts';
import { FirmRecord } from '../firms/firm.ts';
import { QuoteRecord } from '../firms/Quotes.ts';
import type { FixtureSet } from '../fixtures.ts';
import { LocationRecord } from '../locations/Locations.ts';
import { PartRecord } from '../parts/part.ts';
import { RepairRecord } from '../repairs/repair.ts';
import { Room } from '../room.ts';

const listOf = (schema: Schema.Top) =>
	Schema.decodeUnknownEffect(
		Schema.Array(Schema.toType(schema)) as unknown as Schema.Codec<unknown>,
		{ onExcessProperty: 'error' }
	);

const parts = listOf(PartRecord.schema);
const LISTS = {
	rooms: listOf(Room),
	repairs: listOf(RepairRecord.schema),
	parts,
	formerParts: parts,
	locations: listOf(LocationRecord.schema),
	accounts: listOf(
		Schema.Struct({
			...Struct.pick(AccountRecord.schema.fields, ['id', 'name', 'username', 'website', 'note']),
			password: Schema.NullOr(Schema.String),
			recovery: Schema.NullOr(Schema.String),
			createdAt: Schema.Finite,
			changedAt: Schema.NullOr(Schema.Finite)
		})
	),
	checklists: listOf(ChecklistRecord.schema),
	firms: listOf(FirmRecord.schema),
	quotes: listOf(
		Schema.Struct(Struct.pick(QuoteRecord.schema.fields, ['repair', 'firm', 'price', 'day']))
	),
	teams: listOf(Team),
	persons: listOf(Person),
	bookings: listOf(Booking)
} satisfies Record<keyof FixtureSet, unknown>;

const known = new WeakSet<object>();

export const checkKeys = (set: FixtureSet) =>
	Effect.forEach(
		Struct.keys(LISTS).filter((name) => !known.has(set[name])),
		(name) =>
			Effect.matchEffect(LISTS[name](set[name]), {
				onFailure: ({ message }) => Effect.die(new Error(`${name}: ${message}`)),
				onSuccess: () => Effect.sync(() => void known.add(set[name]))
			}),
		{ discard: true }
	);
