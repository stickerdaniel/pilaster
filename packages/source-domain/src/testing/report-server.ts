import { PgClient } from '@effect/sql-pg';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { FileWriter } from '../files/index.ts';
import { layerPostgres } from '../postgres.ts';
import { durableProcessWith } from './one-process.ts';
import { openReports, Products, type Does } from './reports.ts';
import { openFolder } from './storages.ts';

const {
	DATABASE_URL = '',
	SCHEMA = '',
	FOLDER = '',
	WAITS = '0.1 0.3 0.6',
	LASTS = '3',
	GOES_ON = '15'
} = process.env;

const client = PgClient.layer({
	url: Redacted.make(DATABASE_URL),
	startupParameters: { search_path: SCHEMA }
});

const killed = Effect.sync(() => process.kill(process.pid, 'SIGKILL'));
const begun = Deferred.makeUnsafe<void>();

const say = (word: string) => Effect.sync(() => void process.stdout.write(`${word}\n`));

const text: Does['text'] = Effect.fnUntraced(function* ({ of }, run) {
	yield* say('begun');
	yield* Deferred.succeed(begun, undefined);
	const rows = yield* run.step('counted', Schema.Int, Stream.runCount(run.rows(Products)));
	yield* run.progress(1, 2);
	if (of === 'kills') {
		yield* Effect.sleep('1200 millis');
		yield* killed;
	}
	yield* Effect.sleep(`${Number(LASTS)} seconds`);
	return `${rows} products`;
});

const serve = Effect.gen(function* () {
	const { writer } = yield* openFolder(FOLDER);
	const reports = yield* openReports({
		pace: { waits: WAITS.split(' ').map(Number) },
		does: { text },
		storage: { layer: Layer.succeed(FileWriter, writer) },
		store: layerPostgres(client),
		host: durableProcessWith({ isOff: () => false }, `${Number(GOES_ON)} seconds`).pipe(
			Layer.provide(client),
			Layer.orDie
		)
	});
	const [command, id = '', of = ''] = process.argv.slice(2);
	if (command === 'start') {
		yield* reports.stock([{ id: 'mug' }, { id: 'cup' }]);
		yield* reports.ada.StockText({ id, of }, { commandId: `start/${id}` });
	}
	if (of === 'stopped') yield* Deferred.await(begun);
	if (command === 'stop') yield* Effect.sleep('2 seconds');
	if (command === 'stop' || of === 'stopped') yield* reports.ada.PilasterCancelRun({ id });
	if (of === 'stopped') yield* killed;
	yield* say('serves');
	yield* Effect.callback<void>((stopped) => {
		process.once('SIGTERM', () => stopped(Effect.void));
	});
});

await Effect.runPromise(Effect.scoped(serve));
process.exit(0);
