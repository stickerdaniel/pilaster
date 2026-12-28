import * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import {
	fieldOf,
	ImportAsked,
	ImportChecked,
	ImportLeft,
	refuse,
	type AnyAction,
	type AnyResource,
	type Imports,
	type Right,
	type RightPair
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { kindOf, type Actor } from './flat.ts';
import { late } from './late.ts';
import { decisionOn } from './origin.ts';
import {
	ChosenId,
	PilasterPartGiven,
	PilasterRunIdTaken,
	PilasterRunMissing,
	PilasterRunNotYours,
	PilasterRunStarted,
	type ManyAction
} from './run.ts';
import { rightsIn } from './standing.ts';
import { isOfImport, StrictCommand, StrictQuery } from './strict.ts';

const REASON_TITLE = 'Why this row stayed out';
const [MOST_ROWS, MOST_PARTS, MOST_COLUMNS, MOST_MET] = [500, 1000, 100, 500];

const whole = (minimum: number, maximum = Number.MAX_SAFE_INTEGER) =>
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

const RowId = ChosenId.check(
	Schema.makeFilter((id) => id.isWellFormed() || 'An id is a text without half a character')
);
const ImportRow = Schema.Struct({
	line: whole(1),
	id: RowId,
	revision: Schema.NullOr(Schema.Int),
	met: upTo(RowId, MOST_MET),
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

export interface Importing extends Pick<ManyAction, 'listed' | 'log'> {
	readonly by: string | undefined;
	readonly create: AnyAction;
	readonly update: AnyAction;
	readonly rights: Readonly<Record<'create' | 'change', readonly Right[]>>;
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
			description: `Import a file with ${many}. Give the import an id that begins with import- and is not in use, and the number of parts. Then send each part with PilasterImportRows, and ask PilasterRunAnswer for the result.`
		}
	);
	return Object.assign(Start, { servesPanel: true as const });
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

export interface DeclaredImport {
	readonly right: Right;
	readonly by?: string | undefined;
}

interface Editing {
	readonly editable: readonly string[];
}

const checkImport = (
	{ resourceName, schema }: AnyResource,
	by: string | undefined,
	editable: readonly string[]
) => {
	const taken = Object.entries(schema.fields).find(
		([field, held]) => fieldOf(field, held).title === REASON_TITLE
	);
	if (taken)
		refuse(
			`The field ${taken[0]} of ${resourceName} has the title "${REASON_TITLE}", which an import gives to its last column. Give the field another title`
		);
	if (by === undefined) return;
	if (!editable.includes(by))
		refuse(
			`${resourceName} would find the record of a row by ${by}, which nobody can set. Use a field of the form, or leave by out`
		);
	const held = schema.fields[by];
	const isWhole = held && !Schema.is(Schema.toType(held))(0.5);
	const kind = held && kindOf(held);
	if (kind !== 'string' && !(kind === 'number' && isWhole))
		refuse(
			`${resourceName} would find the record of a row by ${by}, and this field holds no text and no whole number. Use such a field, or leave by out`
		);
};

const [Rows, Checked] = [upTo(ImportAsked, MOST_ROWS), Schema.Array(ImportChecked)];

export const importsOf = <Session extends Right, Person extends Actor>(
	{ session, person: asker, holds }: Setup<Session, Person>,
	{ PilasterRun }: { readonly PilasterRun: Domain.Aggregate.Any }
) => {
	const asking = asker as Context.Key<never, Person>;
	const rules = Effect.map(deciding, (decidingWith) =>
		decidingWith({ asking, holds: holds as never })
	);
	const GiveRows = Object.assign(
		StrictCommand(
			'PilasterImportRows',
			{
				middleware: [session] as readonly [Session],
				input: { id: Schema.String, part: Schema.Int, rows: upTo(ImportRow, MOST_ROWS) },
				events: [PilasterPartGiven, PilasterRowsGiven],
				rejects: [PilasterRunMissing, PilasterRunOver, PilasterImportRefused]
			},
			{
				description: `One part of the rows of an import that you started, with at most ${MOST_ROWS} rows. The first part is 0. A part that is sent twice counts once.`
			}
		),
		{ servesPanel: true as const }
	);
	const PilasterImportCheck = StrictQuery(
		'PilasterImportCheck',
		{
			middleware: [session] as readonly [Session],
			input: { of: Schema.String, rows: Rows },
			success: Checked,
			rejects: [PilasterImportRefused]
		},
		{
			description: `What an import would do with up to ${MOST_ROWS} rows: the record that each row meets, its values of today, and why a row would stay out. Nothing is written.`
		}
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
			description:
				'The rows that stayed out of an import of your own, with their cells and the reason. Send next as after for the page that follows.'
		}
	);

	const importOf = (
		{ listed, log }: Pick<Importing, 'listed' | 'log'>,
		{ right, by }: DeclaredImport,
		made: Pick<Importing, 'create' | 'update'>
	): Importing & { readonly imports: Imports } => {
		checkImport(listed.resource(), by, (listed.origin.aggregate as never as Editing).editable);
		const { noun, right: rights, create = made.create, update = made.update } = listed.resource();
		const { aggregateName } = listed.origin.aggregate;
		const rightsOf = (...actions: readonly AnyAction[]) =>
			actions.flatMap(({ right, command }) => [right, ...rightsIn(command.middleware)]);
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
		const importing: Importing = {
			listed,
			log,
			by,
			...made,
			rights: {
				create: [...new Set([session, rights.list, rights.record, right, ...creates])],
				change: [...new Set(rightsOf(update, made.update))]
			},
			start
		};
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

export const senderIn = ({ listed: { origin } }: Importing, { command }: AnyAction) =>
	decisionOn(origin.aggregate, command) ??
	refuse(`${origin.aggregate.aggregateName} does not take ${command.tag}`);
