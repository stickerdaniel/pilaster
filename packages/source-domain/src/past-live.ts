import type * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import type { Actor } from './flat.ts';
import type { AnyEvent, Listed } from './origin.ts';
import {
	AT,
	BY,
	ENDED,
	LINK,
	pastIdOf,
	PERSON,
	TODAY,
	TOLD,
	WHAT,
	type Told
} from './past-rows.ts';
import { openPast } from './reader.ts';
import type { AnyRecord } from './sight.ts';
import type { Write } from './store.ts';

interface Heard {
	readonly event: AnyEvent;
	readonly envelope: Domain.Aggregate.Envelope;
}

interface Gone {
	readonly id: string;
	readonly wasLinked: boolean;
	readonly by: Actor;
}

export const pastWriterOf = (listed: Listed) =>
	Effect.map(openPast(listed), (table) => {
		const { link, recordOf, sighted } = listed.origin;
		const { between = ['', ''], Added, Updated, Removed, Deleted } = link ?? {};
		const told = new Map(
			[Added, Updated, Removed].flatMap((event, at): Array<[string, Told]> =>
				event ? [[event.tag, TOLD[at] ?? 'added']] : []
			)
		);
		const unset = Object.fromEntries(
			Object.keys(sighted.schema.fields).map((field) => [field, null])
		);

		const writesOf = ({ event, envelope }: Heard): ReadonlyArray<Write<AnyRecord>> => {
			const { stream, seq } = envelope;
			const written = (id: string, row: AnyRecord | null) => ({ id, row, stream, seq });
			const at = { [AT]: DateTime.toEpochMillis(envelope.at) };
			const what = told.get(event._tag);
			if (what) {
				const record = recordOf(event);
				const { id, name } = event.by as Actor;
				const row = { ...record, ...at, [LINK]: record.id };
				const past = pastIdOf(record.id, seq);
				return [
					written(record.id, { ...row, [WHAT]: TODAY, [BY]: null, [PERSON]: null }),
					written(past, { ...row, id: past, [WHAT]: what, [BY]: name, [PERSON]: id })
				];
			}
			if (event._tag !== Deleted?.tag) return [];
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
		return Effect.fn((heard: readonly Heard[]) => table.write(heard.flatMap(writesOf)));
	});
