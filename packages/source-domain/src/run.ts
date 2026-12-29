import * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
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
import { Actor } from './flat.ts';
import { late } from './late.ts';
import { decisionOn, type Listed, type Origin } from './origin.ts';
import type { Filtered, Log } from './reader.ts';
import { FieldUnseen, LensMissing } from './refusals.ts';
import { rightsIn, type Standings } from './standing.ts';
import { notOfImport, onlyThese, StrictCommand, StrictQuery } from './strict.ts';
import type { AnyWork, WorkStart } from './work.ts';

export { IMPORT };
const MOST_CHOSEN = 1000;

const RunId = Schema.String.check(
	Schema.makeFilter(
		(id) => /^[^/\0]{1,200}$/u.test(id) || 'An id of a run has 1 to 200 characters and no slash'
	)
);
export const OwnRunId = RunId.check(notOfImport('An id of a run'));
const ChosenId = Schema.String.check(
	Schema.makeFilter((id) => /^[^\0]+$/u.test(id) || 'An id of a record is a text that is not empty')
);
const ChosenIds = Schema.Array(ChosenId).check(
	Schema.makeFilter(
		(ids) =>
			ids.length <= MOST_CHOSEN ||
			`An action takes at most ${MOST_CHOSEN.toLocaleString('en')} chosen records, and these are ${ids.length.toLocaleString('en')}. Choose fewer, or send search and filters`
	)
);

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
	right: Schema.String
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

const asksList = late(
	() => import('./list-asked.ts'),
	({ listAsked }) => listAsked
);

type ChosenBy<Filters> =
	| { readonly ids: readonly string[] }
	| { readonly run: string }
	| { readonly search: string; readonly filters: Filters; readonly lens?: string };

const chosenOf = <Filters>(filtered: {
	readonly search: typeof Schema.String;
	readonly filters: Schema.Codec<Filters, unknown>;
	readonly lens: Schema.optionalKey<typeof Schema.String>;
}) =>
	Schema.Union([
		onlyThese({ ids: ChosenIds }),
		onlyThese({ run: RunId }),
		onlyThese(filtered)
	]) as unknown as Schema.Codec<ChosenBy<Filters>>;

export type Chosen = ReturnType<typeof chosenOf<Filtered['filters']>>['Type'];

type AskedFields<A extends AnyAction> = Omit<
	A['command']['fields'],
	'_tag' | Extract<keyof A['given'], string>
>;

const askedFields = ({ command, given }: AnyAction) =>
	Struct.omit(command.fields, ['_tag', ...Object.keys(given)]) as Schema.Struct.Fields;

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
	const Start = StrictCommand(
		startTagOf<A['command']>(action.command),
		{
			middleware: [...new Set(guards)] as unknown as readonly [
				Session,
				Rights['list'],
				Rights['record'],
				...Array<Exclude<A['command']['middleware'][number], typeof Standings>>
			],
			input: { id: OwnRunId, chosen, ...(askedFields(action) as AskedFields<A>) },
			events: [PilasterRunStarted],
			rejects: [
				PilasterRunIdTaken,
				PilasterRunNotYours,
				PilasterRunMissing,
				FieldUnseen,
				LensMissing
			]
		},
		{
			description: `${wordsOf(action.actionName)}, for many ${many} in one run. Choose them by their ids, by a search and filters, or by the id of an import of your own that made them. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it for the result.`
		}
	);
	return Object.assign(Start, { servesPanel: true as const, startsRun: true as const });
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

export const jsonOf = (schema: Schema.Constraint) =>
	Schema.toCodecJson(schema as unknown as Schema.Codec<unknown>) as Schema.Codec<
		unknown,
		Schema.Json
	>;

export const codecOfChosen = ({ chosen }: Pick<ManyAction, 'chosen'>) =>
	jsonOf(chosen) as Schema.Codec<Chosen, Schema.Json>;

export const codecOfAsked = (action: AnyAction) => jsonOf(Schema.Struct(askedFields(action)));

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

interface Read {
	readonly state: RunState;
	readonly record: (event: object) => object;
}

interface Begun<Person> {
	readonly id: string;
	readonly person: Person;
	readonly resource: string;
	readonly chosen: Schema.Json;
	readonly asked: object;
}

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
			{ description: 'Stop a run of your own. The records that are done stay changed.' }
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
			PilasterCancelRun: Effect.fn(function* (held: RunState, { id }: { readonly id: string }) {
				const person = yield* asking;
				const run = knownRun(held);
				if (run?.by.id !== person.id) return yield* new PilasterRunMissing();
				return run.canceled ? [] : [new PilasterRunCanceled({ id })];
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
			description:
				'Where a run of your own stands: how many runs go first, how many records are done, or how it ended, with each record that was left out and the reason.'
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
			description:
				'What a run of your own has made: a text, or a file with an address that opens for 15 minutes. It is null while the run is at work and when it ended without a result. It is Erased when a record that it read was deleted for good.'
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

	const checkFree = (held: RunState, id: string, person: Person) => {
		if (held === null) return Effect.void;
		const isTheirs = knownRun(held)?.by.id === person.id;
		return Effect.fail(isTheirs ? new PilasterRunIdTaken({ id }) : new PilasterRunNotYours({ id }));
	};
	const started = Effect.fnUntraced(function* (
		run: Read,
		action: AnyAction,
		{ id, person, resource, chosen, asked }: Begun<Person>
	) {
		const input = yield* Effect.orDie(Schema.encodeEffect(codecOfAsked(action))(asked));
		const by = { id: person.id, name: person.name };
		return [
			run.record(
				new PilasterRunStarted({ id, by, resource, action: action.actionName, chosen, input })
			)
		];
	});

	const startOf = (
		{ listed, log }: Pick<ManyAction, 'listed' | 'log'>,
		action: AnyAction,
		filtered: Parameters<typeof chosenOf<Filtered['filters']>>[0]
	): ManyAction => {
		const { actionName } = action;
		const taken = ['id', 'chosen'].find((name) => name in askedFields(action));
		if (taken)
			refuse(
				`${actionName} runs on many records and asks the person for ${taken}, which is the name of a part of its start. Fill ${taken} with given, or give the input another name`
			);
		const chosen = chosenOf(filtered);
		const { right, resourceName, noun } = listed.resource();
		const Start = startCommand(session, right, action, chosen as never, noun.other);
		const start = Domain.Decision(
			Start as unknown as Domain.Command.Any,
			{
				reads: { run: PilasterRun, chosen: PilasterRun },
				keyOf: ({ id, chosen }: { readonly id: string; readonly chosen: Chosen }) => ({
					run: id,
					chosen: 'run' in chosen && chosen.run !== id ? [chosen.run] : []
				}),
				decide: Effect.fn(function* (
					{
						run,
						chosen: [from]
					}: {
						readonly run: Read;
						readonly chosen: ReadonlyArray<{ readonly state: RunState }>;
					},
					start: { readonly _tag: string; readonly id: string; readonly chosen: Chosen }
				) {
					const { id, chosen: asked } = start;
					const person = yield* asking;
					yield* checkFree(run.state, id, person);
					if ('run' in asked) {
						const made = knownRun(from?.state ?? null);
						const isMeant = made?.resource === resourceName && made.action === IMPORT;
						if (made?.by.id !== person.id || !isMeant) return yield* new PilasterRunMissing();
					} else if (!('ids' in asked)) {
						const now = yield* Clock.currentTimeMillis;
						const listAsked = yield* asksList;
						yield* listAsked(listed.resource(), asked, { person, holds: holds(person), now });
					}
					return yield* started(run, action, {
						id,
						person,
						resource: resourceName,
						chosen: yield* Effect.orDie(Schema.encodeEffect(codecOfChosen({ chosen }))(asked)),
						asked: Struct.omit(start, ['_tag', 'id', 'chosen'])
					});
				})
			} as never
		) as unknown as Domain.Decision.Any;
		return { listed, log, action, sender: senderOf(listed.origin, action), chosen, start };
	};

	const workOf = (listed: Listed, action: AnyWork): Working => {
		const start = Domain.Decision(
			action.command as unknown as Domain.Command.Any,
			{
				reads: { run: PilasterRun },
				keyOf: ({ id }: { readonly id: string }) => ({ run: id }),
				decide: Effect.fn(function* (
					{ run }: { readonly run: Read },
					start: { readonly _tag: string; readonly id: string }
				) {
					const { id } = start;
					const person = yield* asking;
					yield* checkFree(run.state, id, person);
					return yield* started(run, action, {
						id,
						person,
						resource: listed.resourceName,
						chosen: null,
						asked: Struct.omit(start, ['_tag', 'id'])
					});
				})
			} as never
		) as unknown as Domain.Decision.Any;
		return { listed, action, start };
	};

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
