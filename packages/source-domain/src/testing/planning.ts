import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Random from 'effect/Random';
import type * as Scope from 'effect/Scope';
import type { ImportRow } from '#repo/core/internal';
import { layerPostgres } from '../postgres.ts';
import { openPlaces } from './erasing.ts';
import { openEvents } from './events.ts';
import { layerOneProcess } from './one-process.ts';
import type { startPostgres } from './postgres.ts';

export type Planning = Effect.Success<ReturnType<typeof openEvents>>;
export type Client = Planning['ada'];

type Scenario<A, E> = (planning: Planning) => Effect.Effect<A, E, Scope.Scope>;

export const planned = <A, E>(scenario: Scenario<A, E>) =>
	Effect.scoped(Effect.flatMap(openEvents(), scenario));

export const plannedOnPostgres = <A, E>(
	postgres: Effect.Success<typeof startPostgres>,
	scenario: Scenario<A, E>
) =>
	Effect.scoped(
		Effect.gen(function* () {
			const { database } = yield* openPlaces(postgres);
			const host = layerOneProcess.pipe(Layer.provide(database), Layer.orDie);
			return yield* scenario(yield* openEvents({ store: layerPostgres(database), host }));
		})
	);

export const refusal = <A, E>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(ask), (failure) => JSON.parse(JSON.stringify(failure)) as unknown);

export const unfit = (
	...problems: ReadonlyArray<readonly [fields: readonly string[], text: string | null]>
) => ({
	_tag: 'RecordUnfit',
	problems: problems.map(([fields, text]) => ({ fields, text }))
});

export const sold = {
	id: 'fair',
	name: 'Fair',
	tickets: 'sold',
	price: 12,
	seats: 80
} as const;

export const walk = { id: 'walk', name: 'Walk', guide: { en: '', de: '' } } as const;

type Commits = NonNullable<NonNullable<Parameters<Client['EventDetails']>[1]>['atLeast']>;

export const eventOf = (client: Client, { commits }: { readonly commits: Commits }, id = 'fair') =>
	Effect.map(client.EventDetails({ id }, { atLeast: commits }), (found) => found?.record);

export const importRow = Effect.fn(function* (
	{ ended }: Planning,
	client: Client,
	values: ImportRow['values']
) {
	const [checked] = yield* client.PilasterImportCheck({
		of: 'Events',
		rows: [{ line: 1, id: null, own: 'row-1', values, names: {}, unread: [] }]
	});
	if (!checked) return yield* Effect.die('The server left the row out');
	const run = `import-${yield* Random.nextInt}`;
	yield* client.EventImport({
		id: run,
		file: 'events.csv',
		columns: Object.keys(values),
		rows: 1,
		parts: 1,
		existing: 'change'
	});
	const { line, id, revision, met, reason } = checked;
	const cells = Object.values(values).map(String);
	const row = { line, id, revision, met, values: checked.values, cells, reason: null };
	yield* client.PilasterImportRows({ id: run, part: 0, rows: [row] });
	const answer = yield* ended(run, client);
	const left = yield* client.PilasterImportLeft({ id: run, after: null });
	return {
		id,
		reason,
		values: checked.values,
		answer,
		left: left.rows.map(({ reason }) => reason)
	};
});
