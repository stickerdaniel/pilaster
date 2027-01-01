import * as Arr from 'effect/Array';
import * as Clock from 'effect/Clock';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { isFilled, isWhole, journalFor, lookOf } from './filled.ts';
import { isOnRunner } from './on-runner.ts';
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
const ASKS_EVERY = '1 second';
const NEWER_WITHIN = '100 millis';
const CLOCKS_DIFFER = 120_000;
const COMPARED_AT_ONCE = 1000;
const READ_AT_ONCE = 100;
const WRITTEN_AT_ONCE = 4;
const LOOK_AGAIN = Schedule.min([Schedule.exponential('1 second'), Schedule.spaced(LOOKS_EVERY)]);

interface Target {
	readonly table: Table<AnyRecord>;
	readonly rows: RowsFrom;
	readonly isPast: boolean;
}

const readerFor = ({ origin: { aggregate } }: Listed) => {
	const codecs = new Map(
		aggregate.definition.events.map((event) => [
			event.tag,
			Schema.decodeUnknownEffect(Schema.toCodecJson(event as unknown as Schema.Codec<AnyEvent>))
		])
	);
	const decoded = (event: KeptEvent['event']): Effect.Effect<AnyEvent, unknown> =>
		codecs.get(event._tag)?.(event) ?? Effect.fail(`The event ${event._tag} is unknown`);
	return ({ event, envelope }: KeptEvent) =>
		Effect.map(decoded(event), (read): Heard => ({
			event: read,
			envelope: {
				...envelope,
				at: DateTime.makeUnsafe(envelope.at),
				correlationId: envelope.correlationId ?? envelope.commandId
			}
		}));
};

const targetsOf = Effect.fnUntraced(function* (listed: Listed) {
	const rows: Target = { table: yield* openRows(listed), rows: rowsOf(listed), isPast: false };
	if (!listed.past) return [rows];
	return [rows, { table: yield* openPast(listed), rows: pastRowsOf(listed), isPast: true }];
});

const lookerOf = Effect.fnUntraced(function* (listed: Listed) {
	const { look, turn } = yield* lookOf(listed);
	const { aggregateName } = listed.origin.aggregate;
	const deletions = yield* openDeletions;
	const targets = yield* targetsOf(listed);
	const read = readerFor(listed);

	const lackingIn = ({ table }: Target, among: readonly Kept[]) =>
		Effect.map(table.seen(among.map(({ id }) => id)), (standing) =>
			among.filter(({ id, version }) => {
				const seen = standing.get(id);
				return !seen || seen.lacksPast || seen.seqIn(`${aggregateName}/${id}`) < version;
			})
		);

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
		const heard = yield* Effect.result(Effect.forEach(events, read));
		if (Result.isSuccess(heard)) {
			look.unread.delete(kept.id);
			return heard.success;
		}
		if (!look.unread.has(kept.id))
			yield* Effect.logError(
				`The record ${kept.id} of ${listed.resourceName} cannot be read with this schema, so the list lacks it and nobody can export the list. Give each new field a first value with Schema.withDecodingDefaultKey`,
				heard.failure
			);
		look.unread.set(kept.id, kept);
		return [];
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
				const heard = yield* readAll(kept, events.get(kept.id) ?? []);
				const rows = new Map<string, RowWrite>();
				for (const row of target.rows.rowsFrom(heard, NOTHING_HELD)) rows.set(row.id, row);
				const left = [...rows.values()].filter(
					({ row }) => !gone.has(kept.id) || row?.[WHAT] === ENDED
				);
				if (left.length === 0) return [];
				yield* target.table.write(left);
				return gone.has(kept.id) ? [] : [kept];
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
			const endless = new Set(yield* withoutEnd(target, [...gone]));
			const due = lacking.filter(({ id }) => !gone.has(id) || endless.has(id));
			const written = (yield* Effect.forEach(Arr.chunksOf(due, READ_AT_ONCE), (part) =>
				write(journal, target, part, gone)
			)).flat();
			mended = Math.max(mended, written.length);
			lacking = yield* lackingIn(target, written);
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
		if (!(yield* journalFor(listed))) return yield* isFilled(listed);
		yield* lookAgain(listed);
		return isWhole(look);
	});
	while (!(yield* look.alone.withPermits(1)(once))) yield* Effect.sleep(ASKS_EVERY);
});

export const wholeLive = (listed: Listed) =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			if (listed.origin.begins === undefined || (yield* isOnRunner)) return;
			const { look } = yield* lookOf(listed);
			yield* Effect.repeat(journalFor(listed), {
				until: (journal) => journal !== undefined,
				schedule: LOOK_AGAIN
			}).pipe(
				Effect.andThen(look.alone.withPermits(1)(lookAgain(listed))),
				Effect.sandbox,
				Effect.tapError((cause) =>
					Effect.logWarning(
						`Nobody could look for records that ${listed.resourceName} lacks`,
						cause
					)
				),
				Effect.retry(LOOK_AGAIN),
				Effect.repeat(Schedule.spaced(LOOKS_EVERY)),
				Effect.forkScoped
			);
		})
	);
