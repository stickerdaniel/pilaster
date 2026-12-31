import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { filterOf } from '#repo/core/internal';
import { agoOf } from './moments.ts';
import { oneOf } from './one-of.ts';
import { RecordStore } from './store.ts';

const Visit = Schema.Struct({
	id: Schema.String,
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } })
});
const asks = Schema.decodeUnknownSync(Schema.Struct({ at: filterOf(Visit.fields.at) }));

const BERLIN = 'Europe/Berlin';

test.each<[string, string, string, string, readonly [string, string], readonly [string, string]]>([
	[
		'the day of the change to summer time has 23 hours, and noon stands against noon',
		'today',
		BERLIN,
		'2026-03-29T12:00:00+02:00',
		['2026-03-29T00:00:00+01:00', '2026-03-29T12:00:00+02:00'],
		['2026-03-28T00:00:00+01:00', '2026-03-28T12:00:00+01:00']
	],
	[
		'a day that is over stands whole against a whole day',
		'yesterday',
		BERLIN,
		'2026-03-30T09:00:00+02:00',
		['2026-03-29T00:00:00+01:00', '2026-03-29T23:59:59.999+02:00'],
		['2026-03-28T00:00:00+01:00', '2026-03-28T23:59:59.999+01:00']
	],
	[
		'a week begins on Monday',
		'this week',
		BERLIN,
		'2026-03-30T00:30:00+02:00',
		['2026-03-30T00:00:00+02:00', '2026-03-30T00:30:00+02:00'],
		['2026-03-23T00:00:00+01:00', '2026-03-23T00:30:00+01:00']
	],
	[
		'a week ends with Sunday',
		'this week',
		BERLIN,
		'2026-03-29T14:00:00+02:00',
		['2026-03-23T00:00:00+01:00', '2026-03-29T14:00:00+02:00'],
		['2026-03-16T00:00:00+01:00', '2026-03-22T14:00:00+01:00']
	],
	[
		'the 31st stands against the 31st',
		'this month',
		BERLIN,
		'2026-01-31T14:00:00+01:00',
		['2026-01-01T00:00:00+01:00', '2026-01-31T14:00:00+01:00'],
		['2025-12-01T00:00:00+01:00', '2025-12-31T14:00:00+01:00']
	],
	[
		'the 31st of March stands against the whole of February',
		'this month',
		BERLIN,
		'2026-03-31T14:00:00+02:00',
		['2026-03-01T00:00:00+01:00', '2026-03-31T14:00:00+02:00'],
		['2026-02-01T00:00:00+01:00', '2026-02-28T23:59:59.999+01:00']
	],
	[
		'the last day of February stands against the same day of January',
		'this month',
		BERLIN,
		'2026-02-28T14:00:00+01:00',
		['2026-02-01T00:00:00+01:00', '2026-02-28T14:00:00+01:00'],
		['2026-01-01T00:00:00+01:00', '2026-01-28T14:00:00+01:00']
	],
	[
		'the second month of a quarter stands against the second month of the one before',
		'this quarter',
		BERLIN,
		'2026-05-31T14:00:00+02:00',
		['2026-04-01T00:00:00+02:00', '2026-05-31T14:00:00+02:00'],
		['2026-01-01T00:00:00+01:00', '2026-02-28T23:59:59.999+01:00']
	],
	[
		'the first minutes of a year stand against the first minutes of the year before',
		'this year',
		BERLIN,
		'2027-01-01T00:10:00+01:00',
		['2027-01-01T00:00:00+01:00', '2027-01-01T00:10:00+01:00'],
		['2026-01-01T00:00:00+01:00', '2026-01-01T00:10:00+01:00']
	],
	[
		'the leap day stands against the end of February',
		'this year',
		BERLIN,
		'2028-02-29T14:00:00+01:00',
		['2028-01-01T00:00:00+01:00', '2028-02-29T14:00:00+01:00'],
		['2027-01-01T00:00:00+01:00', '2027-02-28T23:59:59.999+01:00']
	],
	[
		'thirteen hours ahead the new year has begun, and its first day is today',
		'this year',
		'Pacific/Kiritimati',
		'2026-12-31T12:00:00+01:00',
		['2027-01-01T00:00:00+14:00', '2027-01-01T01:00:00+14:00'],
		['2026-01-01T00:00:00+14:00', '2026-01-01T01:00:00+14:00']
	]
])('%s', (_, during, zone, clock, own, before) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const now = Date.parse(clock);
			const { table } = yield* RecordStore;
			const visits = yield* table({
				name: 'Visits',
				schema: Visit,
				search: [],
				filters: [],
				sorts: ['id']
			});
			const edges = ([from, to]: readonly [string, string]) => [Date.parse(from), Date.parse(to)];
			const written = [own, before].flatMap((span) => {
				const [from = 0, to = 0] = edges(span);
				return [from - 1, from, to, to + 1];
			});
			yield* visits.write(
				[...new Set(written)].map((at, index) => ({
					id: String(at),
					row: { id: String(at), at },
					stream: String(at),
					seq: index + 1
				}))
			);
			const { at = [] } = asks({ at: [{ during, zone }] });
			const found = (moment: number) =>
				Effect.map(visits.all(oneOf({ at }, moment)), (all) =>
					all.map((visit) => visit.at).toSorted((one, other) => one - other)
				);
			const within = (span: readonly [string, string]) => {
				const [from = 0, to = 0] = edges(span);
				return [...new Set(written)]
					.filter((each) => each >= from && each <= to)
					.toSorted((one, other) => one - other);
			};
			expect(yield* found(now)).toEqual(within(own));
			expect(yield* found(now - (agoOf(at, now) ?? 0))).toEqual(within(before));
		}).pipe(Effect.provide(RecordStore.layerMemory), Effect.scoped)
	)
);
