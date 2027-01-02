import * as Arr from 'effect/Array';
import * as Clock from 'effect/Clock';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { isFilled, isFilledByDomain, isWhole, journalFor, lookOf } from './filled.ts';
import { isOnServer } from './on-server.ts';
import type { AnyEvent, Listed } from './origin.ts';
import { pastRowsOf } from './past-live.ts';
import { ENDED, LINK, WHAT } from './past-rows.ts';
import {
	NOTHING_HELD,
	openPast,
	openRows,
	rowsOf,
	type Heard,
	type RowsFrom,
	type RowWrite
} from './reader.ts';
import type { AnyRecord, Where } from './sight.ts';
import {
	openDeletions,
	type Journal,
	type Kept,
	type KeptEvent,
	type RecordStore,
	type Table
} from './store.ts';

const LOOKS_EVERY = '30 seconds';
const LOOKS_AT_FIRST_EVERY = '1 second';
const AT_FIRST = '5 minutes';
const NEWER_WITHIN = '100 millis';
const CLOCKS_DIFFER = 120_000;
const COMPARED_AT_ONCE = 1000;
const READ_AT_ONCE = 100;
const WRITTEN_AT_ONCE = 4;
const NAMED_AT_MOST = 5;
const AFTER_A_FAILURE = Schedule.min([
	Schedule.exponential('1 second'),
	Schedule.spaced(LOOKS_EVERY)
]);
const LOOKS = Schedule.spaced(LOOKS_AT_FIRST_EVERY).pipe(
	Schedule.upTo({ duration: AT_FIRST }),
	Schedule.concat(Schedule.spaced(LOOKS_EVERY))
);

interface Target {
	readonly table: Table<AnyRecord>;
	readonly rows: RowsFrom;
	readonly isPast: boolean;
	readonly left: Map<string, number>;
}

interface Written extends Kept {
	readonly reaches: number;
	readonly unknown: readonly string[];
}

const readerFor = ({ origin: { aggregate } }: Listed) => {
	const codecs = new Map(
		aggregate.definition.events.map((event) => [
			event.tag,
			Schema.decodeUnknownEffect(Schema.toCodecJson(event as unknown as Schema.Codec<AnyEvent>))
		])
	);
	return (events: readonly KeptEvent[]) => {
		const [known, unknown] = Arr.partition(events, ({ event, envelope }) => {
			const decoded = codecs.get(event._tag)?.(event);
			return decoded ? Result.succeed({ decoded, envelope }) : Result.fail(event._tag);
		});
		const heard = Effect.forEach(known, ({ decoded, envelope }) =>
			Effect.map(decoded, (event): Heard => ({
				event,
				envelope: {
					...envelope,
					at: DateTime.makeUnsafe(envelope.at),
					correlationId: envelope.correlationId ?? envelope.commandId
				}
			}))
		);
		return { unknown, heard };
	};
};

const targetsOf = Effect.fnUntraced(function* (listed: Listed) {
	const rows: Target = {
		table: yield* openRows(listed),
		rows: rowsOf(listed),
		isPast: false,
		left: new Map()
	};
	if (!listed.past) return [rows];
	const past: Target = {
		table: yield* openPast(listed),
		rows: pastRowsOf(listed),
		isPast: true,
		left: new Map()
	};
	return [rows, past];
});

const lookerOf = Effect.fnUntraced(function* (listed: Listed) {
	const { look, turn } = yield* lookOf(listed);
	const { aggregateName } = listed.origin.aggregate;
	const deletions = yield* openDeletions;
	const targets = yield* targetsOf(listed);
	const read = readerFor(listed);

	const standingIn = ({ table }: Target, among: readonly Kept[]) =>
		Effect.map(table.seen(among.map(({ id }) => id)), (standing) => ({ id, version }: Kept) => {
			const seen = standing.get(id);
			const seq = seen?.seqIn(`${aggregateName}/${id}`) ?? 0;
			return {
				seq,
				lacksPast: seen?.lacksPast,
				isLacking: !seen || seen.lacksPast || seq < version
			};
		});

	const lackingIn = (target: Target, among: readonly Kept[]) =>
		Effect.map(standingIn(target, among), (standing) =>
			among.filter(
				(kept) => (target.left.get(kept.id) ?? 0) < kept.version && standing(kept).isLacking
			)
		);

	const leave = Effect.fnUntraced(function* (
		{ left, isPast }: Target,
		incomplete: readonly Written[]
	) {
		const fresh = incomplete.filter(({ id }) => !left.has(id));
		for (const { id, version } of incomplete) left.set(id, version);
		if (isPast || fresh.length === 0) return;
		const unknown = [...new Set(fresh.flatMap(({ unknown }) => unknown))];
		const some = fresh.slice(0, NAMED_AT_MOST).map(({ id }) => id);
		const reason =
			unknown.length > 0
				? `This release does not know ${unknown.join(', ')}`
				: 'Some of their events are gone';
		yield* Effect.logWarning(
			`The list ${listed.resourceName} shows ${fresh.length} ${fresh.length === 1 ? 'record' : 'records'} only as far as it can read the events: ${some.join(', ')}${fresh.length > some.length ? ' and others' : ''}. ${reason}`
		);
	});

	const removeFrom = Effect.fnUntraced(function* (
		{ table, isPast }: Target,
		gone: readonly string[]
	) {
		if (isPast || gone.length === 0) return;
		const standing = yield* table.seen(gone);
		yield* deletions.forget(aggregateName, [...standing.keys()]);
	});

	const withoutEnd = Effect.fnUntraced(function* (
		{ table, isPast }: Target,
		gone: readonly string[]
	) {
		if (!isPast || gone.length === 0) return [];
		const ended = yield* table.all({ where: { [LINK]: { in: gone } } as Where });
		const known = new Set(ended.map((row) => row[LINK]));
		return gone.filter((id) => !known.has(id));
	});

	const readAll = Effect.fnUntraced(function* (kept: Kept, events: readonly KeptEvent[]) {
		const { heard: decoded, unknown } = read(events);
		const heard = yield* Effect.result(decoded);
		if (Result.isSuccess(heard)) {
			look.unread.delete(kept.id);
			return { heard: heard.success, unknown };
		}
		if (!look.unread.has(kept.id))
			yield* Effect.logError(
				`The record ${kept.id} of ${listed.resourceName} cannot be read with this schema, so the list lacks it and nobody can export the list. Give each new field a first value with Schema.withDecodingDefaultKey`,
				heard.failure
			);
		look.unread.set(kept.id, kept);
		return { heard: [], unknown };
	});

	const write = Effect.fnUntraced(function* (
		journal: Journal,
		target: Target,
		lacking: readonly Kept[],
		gone: ReadonlySet<string>
	) {
		const events = Map.groupBy(yield* journal.events(lacking.map(({ id }) => id)), ({ id }) => id);
		const written = yield* Effect.forEach(
			lacking,
			Effect.fnUntraced(function* (kept) {
				const own = events.get(kept.id) ?? [];
				const { heard, unknown } = yield* readAll(kept, own);
				const rows = new Map<string, RowWrite>();
				for (const row of target.rows.rowsFrom(heard, NOTHING_HELD)) rows.set(row.id, row);
				const left = [...rows.values()].filter(
					({ row }) => !gone.has(kept.id) || row?.[WHAT] === ENDED
				);
				if (left.length === 0) return [];
				yield* target.table.write(left);
				if (gone.has(kept.id)) return [];
				return [
					{
						id: kept.id,
						version: own.at(-1)?.envelope.seq ?? kept.version,
						reaches: rows.get(kept.id)?.seq ?? 0,
						unknown
					} satisfies Written
				];
			}),
			{ concurrency: WRITTEN_AT_ONCE }
		);
		return written.flat();
	});

	const mend = Effect.fnUntraced(function* (
		journal: Journal,
		target: Target,
		among: readonly Kept[]
	) {
		let mended = 0;
		let lacking: readonly Kept[] = yield* lackingIn(target, among);
		if (!target.isPast) {
			const left = new Set(lacking.map(({ id }) => id));
			for (const { id } of among) if (!left.has(id)) look.unread.delete(id);
		}
		while (lacking.length > 0) {
			const ids = lacking.map(({ id }) => id);
			const gone = new Set((yield* deletions.among(aggregateName, ids)).map(({ id }) => id));
			for (const id of gone) look.unread.delete(id);
			yield* removeFrom(target, [...gone]);
			const endless = new Set(yield* withoutEnd(target, [...gone]));
			const due = lacking.filter(({ id }) => !gone.has(id) || endless.has(id));
			const written = (yield* Effect.forEach(Arr.chunksOf(due, READ_AT_ONCE), (part) =>
				write(journal, target, part, gone)
			)).flat();
			const standing = yield* standingIn(target, written);
			const [moving, settled] = Arr.partition(written, (each) => {
				const { seq, lacksPast } = standing(each);
				const isMoving = seq < each.reaches || (lacksPast && seq > each.version);
				return isMoving ? Result.succeed(each) : Result.fail(each);
			});
			const incomplete = settled.filter((each) => standing(each).isLacking);
			yield* leave(target, incomplete);
			mended = Math.max(mended, written.length - incomplete.length);
			lacking = moving;
			if (lacking.length > 0) yield* Effect.sleep(NEWER_WITHIN);
		}
		return mended;
	});

	const mendAll = (journal: Journal, among: readonly Kept[]) =>
		among.length === 0
			? Effect.succeed(0)
			: turn.withPermits(1)(
					Effect.map(
						Effect.forEach(targets, (target) => mend(journal, target, among)),
						([rows = 0]) => rows
					)
				);

	const lookAtAll = Effect.fnUntraced(function* (journal: Journal) {
		let mended = 0;
		let page = yield* journal.page();
		while (page.length > 0) {
			mended += yield* mendAll(journal, page);
			page = yield* journal.page(page.at(-1)?.id);
		}
		if (mended > 0)
			yield* Effect.logInfo(
				`The list ${listed.resourceName} lacked ${mended} ${mended === 1 ? 'record' : 'records'}. The server wrote them from their events`
			);
	});

	const lookAtLate = Effect.fnUntraced(function* (journal: Journal, since: number) {
		const late = [...look.unread.values(), ...(yield* journal.since(since))];
		const among = [...new Map(late.map((kept) => [kept.id, kept])).values()];
		for (const part of Arr.chunksOf(among, COMPARED_AT_ONCE)) yield* mendAll(journal, part);
	});

	const lookWith = Effect.fnUntraced(function* (journal: Journal) {
		const began = yield* Clock.currentTimeMillis;
		const { lookedAt } = look;
		yield* lookedAt === undefined
			? lookAtAll(journal)
			: lookAtLate(journal, lookedAt - CLOCKS_DIFFER);
		look.lookedAt = began;
	});

	return journalFor(listed).pipe(
		Effect.flatMap((journal) => (journal ? lookWith(journal) : Effect.void)),
		Effect.provideContext(yield* Effect.context<RecordStore>())
	);
});

const lookAgain = Effect.fnUntraced(function* (listed: Listed) {
	const { look } = yield* lookOf(listed);
	const again: Effect.Effect<void> = look.again ?? (yield* lookerOf(listed));
	look.again = again;
	yield* again;
});

export const whole = Effect.fnUntraced(function* (
	listed: Listed
): Effect.fn.Return<void, never, RecordStore> {
	const { look } = yield* lookOf(listed);
	const once = Effect.gen(function* () {
		if (isWhole(look)) return true;
		if (yield* isFilledByDomain(listed)) return yield* isFilled(listed);
		yield* lookAgain(listed);
		return isWhole(look);
	});
	while (!(yield* look.alone.withPermits(1)(once))) yield* Effect.sleep(LOOKS_AT_FIRST_EVERY);
});

export const wholeLive = (listed: Listed) =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			if ((yield* isFilledByDomain(listed)) || !(yield* isOnServer)) return;
			const { look } = yield* lookOf(listed);
			yield* look.alone
				.withPermits(1)(lookAgain(listed))
				.pipe(
					Effect.sandbox,
					Effect.tapError((cause) =>
						Effect.logWarning(
							`Nobody could look for records that ${listed.resourceName} lacks`,
							cause
						)
					),
					Effect.retry(AFTER_A_FAILURE),
					Effect.repeat(LOOKS),
					Effect.forkScoped
				);
		})
	);
