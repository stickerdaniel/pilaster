import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { Right } from '#repo/core/internal';
import type { Actor } from './flat.ts';
import type { Holds } from './named.ts';
import { withoutTexts } from './secret-marks.ts';
import { rightsIn } from './standing.ts';
import {
	ImportInput,
	PilasterImportOpened,
	PilasterImportRefused,
	PilasterRowsGiven,
	PilasterRunOver,
	rightsOf,
	type Importing,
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
	type KnownRun,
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

export const rightsFor = (
	{ listed, update, start }: Importing,
	existing: ImportInput['existing']
): readonly Right[] => [
	...rightsIn(start.command.middleware),
	...(existing === 'change' ? rightsOf(listed.resource().update ?? update, update) : [])
];

export const mayImport = (
	holds: Holds,
	person: Actor,
	importing: Importing,
	existing: ImportInput['existing']
) => rightsFor(importing, existing).every(holds(person as never));

export const existingIn = ({ input }: KnownRun): ImportInput['existing'] =>
	Option.match(Schema.decodeUnknownOption(ImportInput)(input), {
		onNone: () => 'change',
		onSome: ({ existing }) => existing
	});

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
		const valuesOf = withoutTexts(importing.listed.origin.sighted.schema.fields);
		return [
			run.record(new PilasterPartGiven({ id, part, at: yield* Clock.currentTimeMillis })),
			held.record(
				new PilasterRowsGiven({
					rows: rows.map((row) => {
						const values = valuesOf(row.values);
						const dropped = Object.entries(row.values).flatMap(([field, value]) =>
							values[field] === value ? [] : [value]
						);
						const cells = row.cells.map((cell) => (dropped.includes(cell) ? '' : cell));
						return { ...row, values, cells };
					})
				})
			)
		];
	})
});
