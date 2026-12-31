import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import type { Moved } from 'pilaster/domain';
import { FileWriter, folderOf } from 'pilaster/domain/files';
import { MemberRecord, TeamRecord } from './club.ts';
import { membersAfter, teamsAfter } from './old.ts';

const MOVE = {
	commandId: 'move from the old club',
	by: { id: 'move', name: 'Move from the old club' }
};

const eachPage = Effect.fn(function* <Row extends { readonly id: number }, E, R, E2, R2>(
	pageAfter: (id: number) => Effect.Effect<readonly Row[], E, R>,
	bring: (rows: readonly Row[], before: Moved | undefined) => Effect.Effect<Moved, E2, R2>,
	start?: Moved
) {
	let moved = start;
	let rows = yield* pageAfter(0);
	while (rows.length > 0) {
		moved = yield* bring(rows, moved);
		rows = yield* pageAfter(rows.at(-1)?.id ?? 0);
	}
	return moved;
});

const badgeOf = Effect.fn(function* (id: string, content: Uint8Array | null) {
	if (!content) return null;
	const file = { key: `${folderOf('Member', id)}/badge`, type: 'image/svg+xml' };
	const members = yield* MemberRecord;
	if ((yield* members.get(id)) === null) {
		const files = yield* FileWriter;
		yield* files.write({ ...file, content: Stream.make(content) });
	}
	return { ...file, name: 'badge.svg', size: content.length };
});

export const move = Effect.gen(function* () {
	const teams = yield* eachPage(teamsAfter, (rows, before) =>
		TeamRecord.bring(
			rows.map(({ id, name, lead, place, made, changed }) => ({
				id: String(id),
				name,
				leadId: lead === null ? null : String(lead),
				listPlace: place,
				createdAt: made,
				changedAt: changed
			})),
			{ ...MOVE, before }
		)
	);
	return yield* eachPage(
		membersAfter,
		Effect.fn(function* (rows, before) {
			const members = yield* Effect.forEach(
				rows,
				Effect.fn(function* ({ id, name, team, badge, made, changed, gone }) {
					return {
						id: String(id),
						name,
						teamId: String(team),
						badge: yield* badgeOf(String(id), badge),
						createdAt: made,
						changedAt: changed,
						archivedAt: gone
					};
				}),
				{ concurrency: 8 }
			);
			return yield* MemberRecord.bring(members, { ...MOVE, before });
		}),
		teams
	);
});
