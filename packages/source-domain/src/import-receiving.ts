import type { Receipt } from '@alchemy.run/domain/Rewrite';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { RunEnd } from '#repo/core/internal';
import type { Importer } from './import-live.ts';
import { keyIn } from './import-looks.ts';
import { saying } from './import-texts.ts';
import {
	ImportInput,
	partOf,
	PilasterEmptyPart,
	PilasterImportEnded,
	PilasterImportPart,
	PilasterImports,
	type ImportRow
} from './import.ts';
import type { TakenLine } from './run-rows.ts';
import { IMPORT, knownRun, PilasterRunClosed, type KnownRun, type Runs } from './run.ts';
import { openRunRows } from './store.ts';

interface Host {
	readonly get: (id: string) => Effect.Effect<unknown>;
	readonly import: (
		id: string,
		events: readonly object[],
		options: { readonly commandId: string; readonly expectedVersion: number }
	) => Effect.Effect<unknown, { readonly _tag: 'UnexpectedVersion'; readonly version: number }>;
	readonly rewrite: (
		id: string,
		rewrite: object,
		options: { readonly rewriteId: string }
	) => Effect.Effect<Receipt, unknown>;
	readonly rewritten: (receipt: Receipt) => Effect.Effect<void, unknown>;
}

export const hostOf = (aggregate: unknown) => aggregate as Context.Key<never, Host>;

const recordOnce = (host: Host, id: string, event: object, commandId: string) => {
	const at = (expectedVersion: number): Effect.Effect<void> =>
		host.import(id, [event], { commandId, expectedVersion }).pipe(
			Effect.catchTag('UnexpectedVersion', ({ version }) => at(version)),
			Effect.orDie,
			Effect.asVoid
		);
	return at(0);
};

const MOST_IN_PART = 1000;
type PartState = { readonly rows: readonly ImportRow[] | null } | null;
const SEALED = { sealed: true } as const;

const lineOf =
	(part: number, by: string | undefined) =>
	({ line, id, revision, met, values, cells, reason }: ImportRow, index: number): TakenLine => {
		const key = keyIn(by, values);
		const isOut = reason !== null;
		return {
			at: part * MOST_IN_PART + index,
			line,
			id,
			revision,
			met,
			key: isOut || key === undefined ? null : JSON.stringify(key),
			input: isOut ? null : JSON.stringify(values),
			cells: JSON.stringify(cells),
			settled: isOut ? { outcome: 'refused', reason: saying({ text: reason }) } : null
		};
	};

export const receivingOf = (PilasterRun: Runs['PilasterRun']) =>
	Effect.gen(function* () {
		const rows = yield* openRunRows;
		const runs = yield* hostOf(PilasterRun);
		const parts = yield* hostOf(PilasterImportPart);
		const imports = yield* hostOf(PilasterImports);
		const rowsIn = (key: string, part: number) =>
			Effect.map(parts.get(partOf(key, part)), (held) => (held as PartState)?.rows ?? null);
		const empty = (key: string, part: number) =>
			Effect.orDie(
				Effect.flatMap(
					parts.rewrite(partOf(key, part), new PilasterEmptyPart(), { rewriteId: 'taken' }),
					parts.rewritten
				)
			);
		const givenIn = ({ given = [] }: KnownRun) => given;

		const receive = Effect.fnUntraced(function* (
			key: string,
			{ importing, texts }: Importer,
			taken: Set<number>,
			silent: number
		) {
			const run = knownRun((yield* runs.get(key)) as never);
			if (!run) return { how: 'canceled', reason: null } satisfies RunEnd;
			const { parts: of } = yield* Effect.orDie(Schema.decodeUnknownEffect(ImportInput)(run.input));
			for (const part of givenIn(run)) {
				if (taken.has(part)) continue;
				const given = yield* rowsIn(key, part);
				if (given) {
					yield* rows.take(key, given.map(lineOf(part, importing.by)));
					yield* rows.eraseDeleted(key);
					yield* empty(key, part);
				}
				taken.add(part);
			}
			if (taken.size === of) {
				yield* rows.seal(key, ({ key, id, line }) => saying(texts.repeated(key, id, line)));
				return SEALED;
			}
			const now = yield* Clock.currentTimeMillis;
			const waited = run.givenAt === undefined ? (yield* rows.age(key)) * 1000 : now - run.givenAt;
			return waited < silent
				? null
				: ({
						how: 'stopped',
						reason: { _tag: 'FileMissing', came: taken.size, of }
					} satisfies RunEnd);
		});

		const close = Effect.fnUntraced(function* (key: string) {
			const run = knownRun((yield* runs.get(key)) as never);
			if (!run || run.action !== IMPORT) return;
			yield* recordOnce(runs, key, new PilasterRunClosed({ id: key }), 'closed');
			const closed = knownRun((yield* runs.get(key)) as never) ?? run;
			yield* Effect.forEach(
				givenIn(closed),
				(part) =>
					Effect.flatMap(rowsIn(key, part), (left) => (left ? empty(key, part) : Effect.void)),
				{ concurrency: 4, discard: true }
			);
			const { total } = yield* rows.stands(key);
			if (total === null) yield* rows.drop(key);
			const ended = new PilasterImportEnded({ id: key });
			yield* recordOnce(imports, run.resource, ended, `ended/${key}`);
		});

		return { receive, close };
	});

export const partsLeftIn = (PilasterRun: Runs['PilasterRun']) =>
	Effect.gen(function* () {
		const served = yield* Effect.serviceOption(hostOf(PilasterImports));
		if (Option.isNone(served)) return () => Effect.succeed(0);
		const imports = served.value;
		const runs = yield* hostOf(PilasterRun);
		const parts = yield* hostOf(PilasterImportPart);
		return Effect.fnUntraced(function* (resource: string) {
			const open = (yield* imports.get(resource)) as readonly string[];
			const given = yield* Effect.forEach(open, (id) =>
				Effect.map(runs.get(id), (run) =>
					(knownRun(run as never)?.given ?? []).map((part) => partOf(id, part))
				)
			);
			const held = yield* Effect.forEach(given.flat(), parts.get, { concurrency: 8 });
			return held.filter((part) => (part as PartState)?.rows).length;
		});
	});
