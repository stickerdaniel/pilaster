import * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	CHECKED,
	IMPORT,
	refuse,
	RunAnswer,
	RunResult,
	startTagOf,
	wordsOf,
	type AnyAction,
	type Right,
	type RightPair
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { beginRun, Read, Start } from './begin-run.ts';
import { ChosenIds, except } from './chosen-ids.ts';
import { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { late } from './late.ts';
import { decisionOn, type Listed, type Origin } from './origin.ts';
import type { Filtered, Log } from './reader.ts';
import { FieldUnseen, LensMissing } from './refusals.ts';
import { rightsIn, type Standings } from './standing.ts';
import { notOfImport, onlyThese, StrictCommand, StrictQuery } from './strict.ts';
import type { AnyWork, WorkStart } from './work.ts';

export { IMPORT };
const RunId = Schema.String.check(
	Schema.makeFilter(
		(id) => /^[^/\0]{1,200}$/u.test(id) || 'An id of a run has 1 to 200 characters and no slash'
	)
);
const OwnRunId = RunId.check(notOfImport('An id of a run'));

export class PilasterRunStarted extends Domain.Event('PilasterRunStarted', {
	id: Schema.String,
	by: Actor,
	resource: Schema.String,
	action: Schema.String,
	chosen: Schema.Json,
	input: Schema.Json
}) {}
export class PilasterRunCanceled extends Domain.Event('PilasterRunCanceled', {
	id: Schema.String
}) {}
export class PilasterPartGiven extends Domain.Event('PilasterPartGiven', {
	id: Schema.String,
	part: Schema.Int,
	at: Schema.Number
}) {}
export class PilasterRunClosed extends Domain.Event('PilasterRunClosed', {
	id: Schema.String
}) {}
export class PilasterRunForgotten extends Domain.Event('PilasterRunForgotten', {
	id: Schema.String
}) {}
export class PilasterRunIdTaken extends Domain.Rejection('PilasterRunIdTaken', {
	id: Schema.String
}) {}
export class PilasterRunNotYours extends Domain.Rejection('PilasterRunNotYours', {
	id: Schema.String
}) {}
export class PilasterRunMissing extends Domain.Rejection('PilasterRunMissing') {}
export class PilasterResultClosed extends Domain.Rejection('PilasterResultClosed', {
	right: Schema.NullOr(Schema.String)
}) {}

const Forgotten = Schema.Struct({ forgotten: Schema.Literal(true) });
const Known = Schema.Struct({
	...Struct.omit(PilasterRunStarted.fields, ['_tag', 'id']),
	canceled: Schema.Boolean,
	given: Schema.optionalKey(Schema.Array(Schema.Int)),
	givenAt: Schema.optionalKey(Schema.Number),
	closed: Schema.optionalKey(Schema.Literal(true))
});
const RunState = Schema.NullOr(Schema.Union([Forgotten, Known]));
export type RunState = typeof RunState.Type;
export type KnownRun = typeof Known.Type;

export const knownRun = (held: RunState): KnownRun | undefined =>
	held !== null && !('forgotten' in held) ? held : undefined;

export class PilasterRunWork extends Domain.Saga('PilasterRunWork', { key: Schema.String }) {}

const begins = late(
	() => import('./begin-run.ts'),
	(module) => module
);

type ChosenBy<Filters> =
	| { readonly ids: readonly string[] }
	| { readonly run: string }
	| {
			readonly search: string;
			readonly filters: Filters;
			readonly lens?: string;
			readonly except?: readonly string[];
	  };

interface AskedBy<Filters> {
	readonly search: Schema.Codec<string>;
	readonly filters: Schema.Codec<Filters, unknown>;
	readonly lens?: Schema.Constraint;
}

const chosenOf = <Filters>(asked: ReadonlyArray<AskedBy<Filters>>) =>
	Schema.Union([
		onlyThese({ ids: ChosenIds }),
		onlyThese({ run: RunId }),
		...asked.map((filtered) => onlyThese({ ...filtered, except } as Schema.Struct.Fields))
	]) as unknown as Schema.Codec<ChosenBy<Filters>>;

export type Chosen = ReturnType<typeof chosenOf<Filtered['filters']>>['Type'];

type AskedFields<A extends AnyAction> = Omit<
	A['command']['fields'],
	'_tag' | Extract<keyof A['given'], string>
>;

export const askedFields = ({ command, given }: AnyAction) =>
	Struct.omit(command.fields, ['_tag', ...Object.keys(given)]) as Schema.Struct.Fields;

export const beginsWith = <
	const Tag extends string,
	const Guards extends readonly Right[],
	const Fields extends Schema.Struct.Fields,
	const Rejects extends readonly Domain.Rejection.Any[]
>(
	tag: Tag,
	guards: Guards,
	input: Fields,
	rejects: Rejects,
	description: string
) =>
	Object.assign(
		StrictCommand(
			tag,
			{
				middleware: [...new Set<Right>(guards)] as unknown as Guards,
				input: { ...input, id: OwnRunId },
				events: [PilasterRunStarted],
				rejects: [PilasterRunIdTaken, PilasterRunNotYours, ...rejects]
			},
			{ description }
		),
		{ servesPanel: true as const, startsRun: true as const }
	);

const startCommand = <
	Session extends Right,
	Rights extends RightPair,
	Filters,
	A extends AnyAction
>(
	session: Session,
	rights: Rights,
	action: A,
	chosen: Schema.Codec<ChosenBy<Filters>>,
	many: string
) => {
	const guards = [session, rights.list, rights.record, ...rightsIn(action.command.middleware)];
	return beginsWith(
		startTagOf<A['command']>(action.command),
		guards as unknown as readonly [
			Session,
			Rights['list'],
			Rights['record'],
			...Array<Exclude<A['command']['middleware'][number], typeof Standings>>
		],
		{ chosen, ...(askedFields(action) as AskedFields<A>) },
		[PilasterRunMissing, FieldUnseen, LensMissing],
		FOR_TOOLS
			? `${wordsOf(action.actionName)}, for many ${many} in one run. Choose them by their ids, by a search and filters, or by the id of an import of your own that made them. With a search and filters, except takes the ids of up to 1,000 records that will stay as they are. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it for the result.`
			: ''
	);
};

type StartOf<
	Session extends Right,
	Rights extends RightPair,
	Filters,
	A extends AnyAction
> = DecisionClass<
	Extract<ReturnType<typeof startCommand<Session, Rights, Filters, A>>, Domain.Command.Any>,
	{ readonly run: Domain.Aggregate.Any & { readonly aggregateName: 'PilasterRun' } }
>;

export type StartsOf<
	Session extends Right,
	Rights extends RightPair,
	Filters,
	As extends readonly unknown[]
> = As extends readonly [infer First, ...infer Others]
	? First extends AnyAction & { readonly many: true }
		? readonly [
				StartOf<Session, Rights, Filters, First>,
				...StartsOf<Session, Rights, Filters, Others>
			]
		: First extends Pick<AnyWork, 'works' | 'command'>
			? readonly [WorkStart<First['command']>, ...StartsOf<Session, Rights, Filters, Others>]
			: StartsOf<Session, Rights, Filters, Others>
	: readonly [];

export interface ManyAction {
	readonly listed: Listed;
	readonly log: Log<string>;
	readonly action: AnyAction;
	readonly sender: Context.Key<unknown, unknown>;
	readonly chosen: Schema.Codec<Chosen>;
	readonly start: Domain.Decision.Any;
}

export interface Working extends Pick<ManyAction, 'listed' | 'start'> {
	readonly action: AnyWork;
}

export const workIn = (
	works: readonly Working[],
	{ resource, action: name }: { readonly resource: string; readonly action: string }
) =>
	works.find(
		({ listed, action }) => listed.resourceName === resource && action.actionName === name
	);

export const closedIn = <Session extends Right, Person extends Actor>(
	{ session, holds }: Pick<Setup<Session, Person>, 'session' | 'holds'>,
	resources: ReadonlyArray<Pick<ManyAction, 'listed'>>,
	{ action }: Working,
	read: readonly string[],
	person: Person
): PilasterResultClosed | null => {
	const holdsRight = holds(person);
	const own = [session, ...rightsIn(action.command.middleware)].find((right) => !holdsRight(right));
	if (own) return new PilasterResultClosed({ right: own.key });
	const mayRead = (name: string) => {
		const right = resources
			.find(({ listed }) => listed.resourceName === name)
			?.listed.resource().right;
		return right !== undefined && holdsRight(right.list) && holdsRight(right.record);
	};
	return read.every(mayRead) ? null : new PilasterResultClosed({ right: null });
};

const senderOf = (
	{ aggregate }: Origin,
	{ actionName, command }: AnyAction
): Context.Key<unknown, unknown> => {
	const decision = decisionOn(aggregate, command);
	if (decision) return decision;
	const { commands } = aggregate.definition;
	return commands.some((each) => (each as unknown) === command)
		? aggregate
		: refuse(
				`${actionName} runs on many records, and ${aggregate.aggregateName} does not take its command ${command.tag}. Give the command to this aggregate`
			);
};

export const runsOf = <Session extends Right, Person extends Actor>({
	session,
	person: asker,
	holds
}: Setup<Session, Person>) => {
	const asking = asker as Context.Key<never, Person>;

	const PilasterCancelRun = Object.assign(
		StrictCommand(
			'PilasterCancelRun',
			{
				middleware: [session] as readonly [Session],
				input: { id: Schema.String },
				events: [PilasterRunCanceled],
				rejects: [PilasterRunMissing]
			},
			{
				description: FOR_TOOLS
					? 'Stop a run of your own. The records that are done will stay changed.'
					: ''
			}
		),
		{ servesPanel: true as const }
	);
	const PilasterRun = Domain.Aggregate('PilasterRun', {
		id: Schema.String,
		state: RunState,
		initial: null,
		commands: [PilasterCancelRun],
		events: [PilasterRunStarted, PilasterPartGiven, PilasterRunClosed, PilasterRunForgotten],
		keyOf: ({ id }) => id,
		decide: {
			PilasterCancelRun: Effect.fn(function* (held: RunState, { id }: Start) {
				const { cancelRun } = yield* begins;
				return yield* cancelRun(held, id, yield* asking);
			}) as never
		},
		evolve: {
			PilasterRunStarted: (_, { by, resource, action, chosen, input }) => ({
				by,
				resource,
				action,
				chosen,
				input,
				canceled: false
			}),
			PilasterRunCanceled: (held) => {
				const run = knownRun(held);
				return run ? { ...run, canceled: true } : held;
			},
			PilasterPartGiven: (held, { part, at }) => {
				const run = knownRun(held);
				return run ? { ...run, given: [...(run.given ?? []), part], givenAt: at } : held;
			},
			PilasterRunClosed: (held) => {
				const run = knownRun(held);
				return run ? { ...run, closed: true as const } : held;
			},
			PilasterRunForgotten: () => ({ forgotten: true as const })
		}
	});
	const PilasterRunAnswer = StrictQuery(
		'PilasterRunAnswer',
		{
			middleware: [session] as readonly [Session],
			input: { id: Schema.String },
			success: RunAnswer,
			rejects: [PilasterRunMissing]
		},
		{
			description: FOR_TOOLS
				? 'Where a run of your own stands: how many runs go first, how many records are done, or how it ended, with each record that was left out and the reason.'
				: ''
		}
	);
	const PilasterResult = StrictQuery(
		'PilasterResult',
		{
			middleware: [session] as readonly [Session],
			input: { id: Schema.String },
			success: Schema.NullOr(RunResult),
			rejects: [PilasterRunMissing, PilasterResultClosed]
		},
		{
			description: FOR_TOOLS
				? 'What a run of your own has made: a text, or a file with an address that opens for 15 minutes. It is null while the run is at work or ended with nothing, Erased when a record it read was deleted for good, and closed without the rights to what it read.'
				: ''
		}
	);
	const PilasterRunBegins = Domain.Policy('PilasterRunBegins', {
		from: PilasterRun,
		on: [PilasterRunStarted]
	});
	const PilasterForgetRun = Domain.Rewrite('PilasterForgetRun', {
		of: PilasterRun,
		events: {
			PilasterRunStarted: () => null,
			PilasterRunCanceled: () => null,
			PilasterPartGiven: () => null,
			PilasterRunClosed: () => null
		}
	});

	const beginning = (
		{ command, ...offer }: Parameters<typeof beginRun>[0] & { readonly command: unknown },
		reads: object,
		keyOf: (start: never) => object
	) =>
		Domain.Decision(
			command as Domain.Command.Any,
			{
				reads: { run: PilasterRun, ...reads },
				keyOf,
				decide: Effect.fn(function* (read: Read, start: Start) {
					const { beginRun } = yield* begins;
					const person = yield* asking;
					return yield* beginRun(offer, read, start, { person, holds: holds(person) });
				})
			} as never
		) as unknown as Domain.Decision.Any;

	const startOf = (
		{ listed, log }: Pick<ManyAction, 'listed' | 'log'>,
		action: AnyAction,
		asked: ReadonlyArray<AskedBy<Filtered['filters']>>
	): ManyAction => {
		const { actionName } = action;
		if (CHECKED) {
			const taken = ['id', 'chosen'].find((name) => name in askedFields(action));
			if (taken)
				refuse(
					`${actionName} runs on many records and asks the person for ${taken}, which is the name of a part of its start. Fill ${taken} with given, or give the input another name`
				);
		}
		const chosen = chosenOf(asked);
		const { right, noun } = listed.resource();
		const command = startCommand(session, right, action, chosen as never, noun.other);
		const start = beginning(
			{ listed, action, chosen, command },
			{ chosen: PilasterRun },
			({ id, chosen }: { readonly id: string; readonly chosen: Chosen }) => ({
				run: id,
				chosen: 'run' in chosen && chosen.run !== id ? [chosen.run] : []
			})
		);
		return { listed, log, action, sender: senderOf(listed.origin, action), chosen, start };
	};

	const workOf = (listed: Listed, action: AnyWork): Working => ({
		listed,
		action,
		start: beginning({ listed, action, command: action.command }, {}, ({ id }: Start) => ({
			run: id
		}))
	});

	return {
		PilasterRun,
		PilasterCancelRun,
		PilasterRunAnswer,
		PilasterResult,
		PilasterRunBegins,
		PilasterForgetRun,
		startOf,
		workOf
	};
};

type Parts<Session extends Right> = ReturnType<typeof runsOf<Session, Actor>>;
type Part<Session extends Right, P extends keyof Parts<Session>> = Parts<Session>[P];
export interface RunStore<Session extends Right> extends Part<Session, 'PilasterRun'> {
	readonly aggregateName: 'PilasterRun';
}
export interface RunAnswers<Session extends Right> extends Part<Session, 'PilasterRunAnswer'> {
	readonly queryName: 'PilasterRunAnswer';
}
export interface RunResults<Session extends Right> extends Part<Session, 'PilasterResult'> {
	readonly queryName: 'PilasterResult';
}
export interface RunBegins<Session extends Right> extends Part<Session, 'PilasterRunBegins'> {
	readonly policyName: 'PilasterRunBegins';
}
export interface RunForget<Session extends Right> extends Part<Session, 'PilasterForgetRun'> {
	readonly rewriteName: 'PilasterForgetRun';
}

export type Runs = ReturnType<typeof runsOf<Right, Actor>>;
