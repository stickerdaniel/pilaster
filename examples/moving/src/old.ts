import * as Effect from 'effect/Effect';
import { SqlClient } from 'effect/sql/SqlClient';

const ROWS = 500;

export interface OldTeam {
	readonly id: number;
	readonly name: string;
	readonly lead: number | null;
	readonly place: number;
	readonly made: number;
	readonly changed: number | null;
}

export interface OldMember {
	readonly id: number;
	readonly name: string;
	readonly team: number;
	readonly badge: Uint8Array | null;
	readonly made: number;
	readonly changed: number | null;
	readonly gone: number | null;
}

const millis = (column: string) =>
	Effect.map(SqlClient, (sql) =>
		sql.literal(`floor(extract(epoch FROM ${column}) * 1000)::float8`)
	);

export const teamsAfter = Effect.fn(function* (id: number) {
	const sql = yield* SqlClient;
	return yield* sql<OldTeam>`
		SELECT id, name, lead_id AS lead, place,
			${yield* millis('created_at')} AS made,
			${yield* millis('updated_at')} AS changed
		FROM teams WHERE id > ${id} ORDER BY id LIMIT ${ROWS}`;
});

export const membersAfter = Effect.fn(function* (id: number) {
	const sql = yield* SqlClient;
	return yield* sql<OldMember>`
		SELECT id, name, team_id AS team, badge,
			${yield* millis('created_at')} AS made,
			${yield* millis('updated_at')} AS changed,
			${yield* millis('left_at')} AS gone
		FROM members WHERE id > ${id} ORDER BY id LIMIT ${ROWS}`;
});
