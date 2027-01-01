import * as DateTime from 'effect/DateTime';
import type { Actor } from './flat.ts';
import type { Listed } from './origin.ts';
import {
	AT,
	BY,
	ENDED,
	LINK,
	pastFieldsOf,
	pastIdOf,
	PERSON,
	TODAY,
	TOLD,
	WHAT,
	type Told
} from './past-rows.ts';
import {
	isNext,
	openPast,
	standingAfter,
	writingWith,
	type Heard,
	type Held,
	type RowWrite
} from './reader.ts';
import type { AnyRecord } from './sight.ts';
import type { Standing } from './store.ts';

interface Gone {
	readonly id: string;
	readonly wasLinked: boolean;
	readonly by: Actor;
}

export const pastRowsOf = (listed: Listed) => {
	const { link, recordOf } = listed.origin;
	const { between = ['', ''], Added, Updated, Removed, Deleted } = link ?? {};
	const told = new Map(
		[Added, Updated, Removed].flatMap((event, at): Array<[string, Told]> =>
			event ? [[event.tag, TOLD[at] ?? 'added']] : []
		)
	);
	const unset = Object.fromEntries(pastFieldsOf(listed.origin).map(([field]) => [field, null]));

	const writesOf = (
		{ event, envelope }: Heard,
		before: Standing<AnyRecord> | undefined
	): readonly RowWrite[] => {
		const { stream, seq } = envelope;
		const lacksPast = !isNext(envelope, before);
		const written = (id: string, row: AnyRecord | null, lacksPast = false) => ({
			id,
			row,
			stream,
			seq,
			lacksPast
		});
		const at = { [AT]: DateTime.toEpochMillis(envelope.at) };
		const what = told.get(event._tag);
		if (what) {
			const record = recordOf(event);
			const { id, name } = event.by as Actor;
			const row = { ...record, ...at, [LINK]: record.id };
			const past = pastIdOf(record.id, seq);
			return [
				written(record.id, { ...row, [WHAT]: TODAY, [BY]: null, [PERSON]: null }, lacksPast),
				written(past, { ...row, id: past, [WHAT]: what, [BY]: name, [PERSON]: id })
			];
		}
		if (event._tag !== Deleted?.tag)
			return before?.row ? [written(before.row.id, before.row, lacksPast)] : [];
		const gone = event as unknown as Gone & AnyRecord;
		const former = Array.from({ length: seq - 1 }, (_, at) => pastIdOf(gone.id, at + 1));
		const past = pastIdOf(gone.id, seq);
		const ended = {
			...unset,
			...at,
			id: past,
			...Object.fromEntries(between.map((field) => [field, gone[field]])),
			[LINK]: gone.id,
			[WHAT]: ENDED,
			[BY]: gone.by.name,
			[PERSON]: gone.by.id
		};
		return [
			...[gone.id, ...former].map((id) => written(id, null)),
			...(gone.wasLinked ? [written(past, ended)] : [])
		];
	};
	const needs = (heard: readonly Heard[]) => [
		...new Set(
			heard.flatMap(({ event, envelope }) => (envelope.seq === 1 ? [] : [recordOf(event).id]))
		)
	];
	const rowsFrom = (heard: readonly Heard[], held: Held): readonly RowWrite[] => {
		const latest = new Map(held);
		return heard.flatMap((entry) => {
			const { id } = recordOf(entry.event);
			const writes = writesOf(entry, latest.get(id));
			const today = writes.find((write) => write.id === id);
			if (today) latest.set(id, standingAfter(today));
			return writes;
		});
	};
	return { needs, rowsFrom };
};

export const pastWriterOf = (listed: Listed) => writingWith(openPast(listed), pastRowsOf(listed));
