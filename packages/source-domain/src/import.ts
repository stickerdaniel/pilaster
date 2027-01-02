import * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import {
	ImportAsked,
	ImportChecked,
	ImportLeft,
	type AnyAction,
	type Imports,
	type Right,
	type RightPair
} from '#repo/core/internal';
import type { AskerKey, Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { late } from './late.ts';
import {
	PilasterPartGiven,
	PilasterRunIdTaken,
	PilasterRunMissing,
	PilasterRunNotYours,
	PilasterRunStarted,
	type ManyAction
} from './run.ts';
import { rightsIn } from './standing.ts';
import { isOfImport, StrictCommand, StrictQuery, takingNewSecrets } from './strict.ts';

export const MOST_ROWS = 500;
const [MOST_PARTS, MOST_COLUMNS, MOST_WHOLE] = [1000, 100, 2 ** 31 - 1];

const whole = (minimum: number, maximum = MOST_WHOLE) =>
	Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const upTo = <Item extends Schema.Constraint>(item: Item, most: number) =>
	Schema.Array(item).check(Schema.isMaxLength(most));

const ImportId = Schema.String.check(
	Schema.makeFilter(
		(id) =>
			(isOfImport(id) && /^[^/\0]{8,200}$/u.test(id)) ||
			'An id of an import begins with import-, has 8 to 200 characters and no slash'
	)
);

export const isUsableId = (id: string) => /^[^\0]{1,400}$/u.test(id) && id.isWellFormed();
const RowId = Schema.String.check(
	Schema.makeFilter((id) => isUsableId(id) || 'An id has 1 to 400 characters')
);
const ImportRow = Schema.Struct({
	line: whole(1),
	id: RowId,
	revision: Schema.NullOr(whole(1)),
	met: upTo(RowId, MOST_ROWS),
	values: Schema.Record(Schema.String, Schema.Json),
	cells: upTo(Schema.String, MOST_COLUMNS),
	reason: Schema.NullOr(Schema.String)
});
export type ImportRow = typeof ImportRow.Type;

export const ImportInput = Schema.Struct({
	file: Schema.String,
	columns: upTo(Schema.String, MOST_COLUMNS),
	rows: whole(0),
	parts: whole(1, MOST_PARTS),
	existing: Schema.Literals(['leaveOut', 'change'])
});
export type ImportInput = typeof ImportInput.Type;

export class PilasterImportOpened extends Domain.Event('PilasterImportOpened', {
	id: Schema.String
}) {}
export class PilasterImportEnded extends Domain.Event('PilasterImportEnded', {
	id: Schema.String
}) {}
export class PilasterImports extends Domain.Aggregate('PilasterImports', {
	id: Schema.String,
	state: Schema.Array(Schema.String),
	initial: [],
	events: [PilasterImportOpened, PilasterImportEnded],
	evolve: {
		PilasterImportOpened: (open, { id }) => [...open, id],
		PilasterImportEnded: (open, { id }) => open.filter((each) => each !== id)
	}
}) {}

export class PilasterRowsGiven extends Domain.Event('PilasterRowsGiven', {
	rows: Schema.Array(ImportRow)
}) {}
class PilasterRowsTaken extends Domain.Event('PilasterRowsTaken') {}
export class PilasterImportPart extends Domain.Aggregate('PilasterImportPart', {
	id: Schema.String,
	state: Schema.NullOr(Schema.Struct({ rows: Schema.NullOr(Schema.Array(ImportRow)) })),
	initial: null,
	events: [PilasterRowsGiven, PilasterRowsTaken],
	evolve: {
		PilasterRowsGiven: (_, { rows }) => ({ rows }),
		PilasterRowsTaken: () => ({ rows: null })
	}
}) {}
export class PilasterEmptyPart extends Domain.Rewrite('PilasterEmptyPart', {
	of: PilasterImportPart,
	events: { PilasterRowsGiven: () => new PilasterRowsTaken() }
}) {}
export const partOf = (id: string, part: number) => `${id}/${part}`;

export class PilasterRunOver extends Domain.Rejection('PilasterRunOver') {}
export class PilasterImportRefused extends Domain.Rejection('PilasterImportRefused') {}

const deciding = late(
	() => import('./import-deciding.ts'),
	({ importDecidingWith }) => importDecidingWith
);

export interface Importing extends Pick<ManyAction, 'listed' | 'log'>, DeclaredImport {
	readonly create: AnyAction;
	readonly update: AnyAction;
	readonly start: Domain.Decision.Any;
}

const importCommand = <
	Session extends Right,
	Rights extends RightPair,
	W extends Right,
	const N extends string
>(
	session: Session,
	rights: Rights,
	right: W,
	others: readonly Right[],
	name: N,
	many: string
) => {
	const guards = [session, rights.list, rights.record, right, ...others];
	const Start = StrictCommand(
		`${name}Import` as `${N}Import`,
		{
			middleware: [...new Set<Right>(guards)] as unknown as readonly [
				Session,
				Rights['list'],
				Rights['record'],
				...W[]
			],
			input: { id: ImportId, ...ImportInput.fields },
			events: [PilasterRunStarted, PilasterImportOpened],
			rejects: [PilasterRunIdTaken, PilasterRunNotYours, PilasterImportRefused]
		},
		{
			description: FOR_TOOLS
				? `Import a file with ${many}, under a new id that begins with import-. Send its parts with PilasterImportRows, and ask PilasterRunAnswer for the result.`
				: ''
		}
	);
	return Object.assign(Start, { servesPanel: true as const, startsRun: true as const });
};

export type ImportOf<
	Session extends Right,
	Rights extends RightPair,
	W extends Right,
	N extends string
> = DecisionClass<
	Extract<ReturnType<typeof importCommand<Session, Rights, W, N>>, Domain.Command.Any>,
	{
		readonly run: Domain.Aggregate.Any & { readonly aggregateName: 'PilasterRun' };
		readonly open: Domain.Aggregate.Any & { readonly aggregateName: 'PilasterImports' };
	}
>;

export const rightsOf = (...actions: readonly AnyAction[]) =>
	actions.flatMap(({ right, command }) => [right, ...rightsIn(command.middleware)]);

export interface DeclaredImport {
	readonly right: Right;
	readonly by?: string | undefined;
}

const [Rows, Checked] = [upTo(ImportAsked, MOST_ROWS), Schema.Array(ImportChecked)];

export const importsOf = <Session extends Right, Person extends Actor>(
	{ session, person: asker, holds }: Setup<Session, Person>,
	{ PilasterRun }: { readonly PilasterRun: Domain.Aggregate.Any }
) => {
	const asking = asker as AskerKey<never, Person>;
	const rules = Effect.map(deciding, (decidingWith) =>
		decidingWith({ asking, holds: holds as never })
	);
	const GiveRows = Object.assign(
		takingNewSecrets(
			StrictCommand(
				'PilasterImportRows',
				{
					middleware: [session] as readonly [Session],
					input: { id: Schema.String, part: Schema.Int, rows: upTo(ImportRow, MOST_ROWS) },
					events: [PilasterPartGiven, PilasterRowsGiven],
					rejects: [PilasterRunMissing, PilasterRunOver, PilasterImportRefused]
				},
				{
					description: FOR_TOOLS
						? `A part of an import of your own, with at most ${MOST_ROWS} rows. The first part is 0.`
						: ''
				}
			)
		),
		{ servesPanel: true as const }
	);
	const PilasterImportCheck = takingNewSecrets(
		StrictQuery(
			'PilasterImportCheck',
			{
				middleware: [session] as readonly [Session],
				input: { of: Schema.String, rows: Rows },
				success: Checked,
				rejects: [PilasterImportRefused]
			},
			{
				description: FOR_TOOLS
					? `What an import would do with up to ${MOST_ROWS} rows. Nothing will be written.`
					: ''
			}
		)
	);
	const PilasterImportLeft = StrictQuery(
		'PilasterImportLeft',
		{
			middleware: [session] as readonly [Session],
			input: { id: Schema.String, after: Schema.NullOr(Schema.Int) },
			success: ImportLeft,
			rejects: [PilasterRunMissing, PilasterImportRefused]
		},
		{
			description: FOR_TOOLS
				? 'The rows that stayed out of an import of your own. Send next as after for the page that follows.'
				: ''
		}
	);

	const importOf = (
		{ listed, log }: Pick<Importing, 'listed' | 'log'>,
		{ right, by }: DeclaredImport,
		made: Pick<Importing, 'create' | 'update'>
	): Importing & { readonly imports: Imports } => {
		const { noun, right: rights, create = made.create } = listed.resource();
		const { aggregateName } = listed.origin.aggregate;
		const creates = rightsOf(create, made.create);
		const Start = importCommand(session, rights, right, creates, aggregateName, noun.other);
		const start = Domain.Decision(
			Start as unknown as Domain.Command.Any,
			{
				reads: { run: PilasterRun, open: PilasterImports },
				keyOf: ({ id }: { readonly id: string }) => ({ run: id, open: listed.resourceName }),
				decide: (reads: never, input: never) =>
					Effect.flatMap(rules, ({ start }) => start(importing, reads, input))
			} as never
		) as unknown as Domain.Decision.Any;
		const importing: Importing = { listed, log, right, by, ...made, start };
		return { ...importing, imports: { right, by, command: Start as never } };
	};

	const givingFor = (imports: readonly Importing[]) =>
		Domain.Decision(
			GiveRows as unknown as Domain.Command.Any,
			{
				reads: { run: PilasterRun, part: PilasterImportPart },
				keyOf: ({ id, part }: { readonly id: string; readonly part: number }) => ({
					run: id,
					part: partOf(id, part)
				}),
				decide: (reads: never, input: never) =>
					Effect.flatMap(rules, ({ give }) => give(imports, reads, input))
			} as never
		) as unknown as DecisionClass<
			Extract<typeof GiveRows, Domain.Command.Any>,
			{
				readonly run: Domain.Aggregate.Any & { readonly aggregateName: 'PilasterRun' };
				readonly part: Domain.Aggregate.Any & { readonly aggregateName: 'PilasterImportPart' };
			}
		>;

	return { PilasterImportCheck, PilasterImportLeft, importOf, givingFor };
};
export type ImportParts = ReturnType<typeof importsOf<Right, Actor>>;

type Parts<Session extends Right> = ReturnType<typeof importsOf<Session, Actor>>;
type Part<Session extends Right, P extends keyof Parts<Session>> = Parts<Session>[P];
export type ImportRows<Session extends Right> = ReturnType<Part<Session, 'givingFor'>>;
export interface ImportCheck<Session extends Right> extends Part<Session, 'PilasterImportCheck'> {
	readonly queryName: 'PilasterImportCheck';
}
export interface ImportLeftOut<Session extends Right> extends Part<Session, 'PilasterImportLeft'> {
	readonly queryName: 'PilasterImportLeft';
}
