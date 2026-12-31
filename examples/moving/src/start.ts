import { PgClient } from '@effect/sql-pg';
import { ServerHost } from 'alchemy/Runtime/ServerHost';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import type { SqlClient } from 'effect/sql/SqlClient';
import { move } from './move.ts';

type Club = Exclude<Effect.Services<typeof move>, SqlClient>;

export const startMove = Effect.gen(function* () {
	const host = yield* ServerHost;
	const club = yield* Effect.context<Club>();
	const url = yield* Config.Redacted('OLD_DATABASE_URL');
	yield* host.run(
		move.pipe(
			Effect.provide(PgClient.layer({ url })),
			Effect.provideContext(club),
			Effect.flatMap((moved) => Effect.logInfo('The move has ended', moved)),
			Effect.catchCause((cause) => Effect.logError('The move broke off', cause))
		)
	);
});
