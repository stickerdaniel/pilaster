import { PgClient } from '@effect/sql-pg';
import { ServerHost } from 'alchemy/Runtime/ServerHost';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import type { SqlClient } from 'effect/sql/SqlClient';
import type { Moved } from 'pilaster/domain';
import { move } from './move.ts';

type Club = Exclude<Effect.Services<typeof move>, SqlClient>;

const tell = Effect.fn(function* (moved?: Moved) {
	const left = moved?.left ?? [];
	const differs = moved?.differs ?? [];
	for (const { of, id, problems } of left) {
		const reasons = problems.map(({ fields, text }) => [...fields, text].join(': '));
		yield* Effect.logWarning(`${of} ${id} stayed out. ${reasons.join(' ')}`);
	}
	for (const { of, id, fields } of differs)
		yield* Effect.logWarning(
			`${of} ${id} has other values in the old database: ${fields.join(', ')}`
		);
	yield* Effect.logInfo(
		`The move has ended: ${moved?.brought ?? 0} brought, ${left.length} stayed out, ${differs.length} with other values`
	);
});

export const startMove = Effect.gen(function* () {
	const host = yield* ServerHost;
	const club = yield* Effect.context<Club>();
	const url = yield* Config.Redacted('OLD_DATABASE_URL');
	yield* host.run(
		move.pipe(
			Effect.provide(PgClient.layer({ url })),
			Effect.provideContext(club),
			Effect.flatMap(tell),
			Effect.catchCause((cause) => Effect.logError('The move broke off', cause))
		)
	);
});
