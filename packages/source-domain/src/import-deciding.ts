import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Struct from 'effect/Struct';
import type { Right } from '#repo/core/internal';
import type { Actor } from './flat.ts';
import type { Holds } from './named.ts';
import {
	PilasterImportOpened,
	PilasterImportRefused,
	PilasterRowsGiven,
	PilasterRunOver,
	type Importing,
	type ImportInput,
	type ImportRow
} from './import.ts';
import {
	IMPORT,
	knownRun,
	PilasterPartGiven,
	PilasterRunIdTaken,
	PilasterRunMissing,
	PilasterRunNotYours,
	PilasterRunStarted,
	type RunState
} from './run.ts';

interface Read<State> {
	readonly state: State;
	readonly record: (event: object) => object;
}

interface Asking {
	readonly asking: Context.Key<never, Actor>;
	readonly holds: Holds;
}

const isLacking = (holds: Holds, person: Actor, rights: readonly Right[]) =>
	!rights.every(holds(person as never));

export const mayImport = (
	holds: Holds,
	person: Actor,
	{ rights }: Importing,
	existing: ImportInput['existing'] = 'leaveOut'
) =>
	!isLacking(holds, person, rights.create) &&
	(existing === 'leaveOut' || !isLacking(holds, person, rights.change));

export const importDecidingWith = ({ asking, holds }: Asking) => ({
	start: Effect.fn(function* (
		importing: Importing,
		{ run, open }: { readonly run: Read<RunState>; readonly open: Read<readonly string[]> },
		{ id, ...asked }: ImportInput & { readonly _tag: string; readonly id: string }
	) {
		const person = yield* asking;
		if (run.state !== null)
			return yield* knownRun(run.state)?.by.id === person.id
				? new PilasterRunIdTaken({ id })
				: new PilasterRunNotYours({ id });
		if (!mayImport(holds, person, importing, asked.existing))
			return yield* new PilasterImportRefused();
		return [
			run.record(
				new PilasterRunStarted({
					id,
					by: { id: person.id, name: person.name },
					resource: importing.listed.resourceName,
					action: IMPORT,
					chosen: null,
					input: Struct.omit(asked, ['_tag'])
				})
			),
			open.record(new PilasterImportOpened({ id }))
		];
	}),
	give: Effect.fn(function* (
		imports: readonly Importing[],
		{ run, part: held }: { readonly run: Read<RunState>; readonly part: Read<unknown> },
		{
			id,
			part,
			rows
		}: { readonly id: string; readonly part: number; readonly rows: readonly ImportRow[] }
	) {
		const person = yield* asking;
		const known = knownRun(run.state);
		const { existing = 'leaveOut', parts = 0 } = (known?.input ?? {}) as Partial<ImportInput>;
		const isOwn = known?.by.id === person.id && known.action === IMPORT;
		if (!isOwn || part < 0 || part >= parts) return yield* new PilasterRunMissing();
		if (known.closed || known.canceled) return yield* new PilasterRunOver();
		const importing = imports.find(({ listed }) => listed.resourceName === known.resource);
		const changes = rows.some(({ revision }) => revision !== null);
		if (!importing || !mayImport(holds, person, importing, existing))
			return yield* new PilasterImportRefused();
		if (changes && existing !== 'change') return yield* new PilasterImportRefused();
		if (held.state !== null) return [];
		return [
			run.record(new PilasterPartGiven({ id, part, at: yield* Clock.currentTimeMillis })),
			held.record(new PilasterRowsGiven({ rows }))
		];
	})
});
