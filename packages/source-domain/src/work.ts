import type * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Schema from 'effect/Schema';
import type * as Stream from 'effect/Stream';
import {
	CHECKED,
	Action,
	fileTakenIn,
	NewId,
	refuse,
	secretTakenIn,
	wordsOf,
	type ActionClass,
	type AnyAction,
	type AnyResource,
	type Filtered,
	type RecordOf,
	type Right
} from '#repo/core/internal';
import type { FileWriter } from './files/writer.ts';
import { FOR_TOOLS } from './for-tools.ts';
import type { From } from './origin.ts';
import { beginsWith } from './run.ts';
import type { MayHide } from './sight.ts';

export interface MadeFile {
	readonly name: string;
	readonly type: string;
	readonly content: Stream.Stream<Uint8Array, unknown>;
}

export interface Gives {
	readonly file: MadeFile;
	readonly text: string;
}

export interface WorkOf<Name extends string> {
	readonly '~source-domain/Work': Name;
}

type OfRecords = AnyResource & { readonly from: From };
export type SeenRow<R extends OfRecords> = Omit<
	RecordOf<R['schema']>,
	Extract<MayHide<R['from']>, string>
> &
	Partial<
		Pick<
			RecordOf<R['schema']>,
			Extract<keyof RecordOf<R['schema']>, Extract<MayHide<R['from']>, string>>
		>
	>;

export interface Running<Person> {
	readonly person: Effect.Effect<Person>;
	readonly rows: <R extends OfRecords>(
		resource: R,
		filters?: Filtered<R>['filters']
	) => Stream.Stream<SeenRow<R>>;
	readonly step: <A, I, E, R>(
		name: string,
		answer: Schema.Codec<A, I>,
		execute: Effect.Effect<A, E, R>
	) => Effect.Effect<A, E, R>;
	readonly progress: (done: number, of: number) => Effect.Effect<void>;
}

export type Work = (
	input: never,
	run: Running<never>
) => Effect.Effect<Gives[keyof Gives], unknown>;

export interface AnyWork extends AnyAction {
	readonly gives: keyof Gives;
	readonly works: Context.Key<unknown, Work>;
}
export const isWork = (action: AnyAction): action is AnyWork => 'works' in action;

type WorkCommand<
	Name extends string,
	Session extends Right,
	R extends Right,
	Fields extends Schema.Struct.Fields
> = Extract<
	ReturnType<typeof beginsWith<Name, readonly [Session, R], Fields, readonly []>>,
	Domain.Command.Any
>;

export type WorkClass<
	Name extends string,
	Session extends Right,
	Person,
	R extends Right,
	Fields extends Schema.Struct.Fields,
	G extends keyof Gives
> = ActionClass<
	Name,
	WorkCommand<Name, Session, R, Fields>,
	R,
	undefined,
	{ readonly id: typeof NewId },
	never
> & {
	readonly gives: G;
	readonly works: Context.Key<WorkOf<Name>, Work>;
	readonly toLayer: <E, RIn>(
		work: Effect.Effect<
			(
				input: Schema.Struct<Fields>['Type'],
				run: Running<Person>
			) => Effect.Effect<Gives[G], unknown>,
			E,
			RIn
		>
	) => Layer.Layer<WorkOf<Name>, E, RIn>;
};

export type WorkStart<C> = DecisionClass<
	Extract<C, Domain.Command.Any>,
	{ readonly run: Domain.Aggregate.Any & { readonly aggregateName: 'PilasterRun' } }
>;

type WorkNeeds<A> = A extends {
	readonly works: Context.Key<infer Its, Work>;
	readonly gives: infer G;
}
	? Its | (G extends 'file' ? FileWriter : never)
	: never;
export type NeededBy<Works extends readonly unknown[]> = WorkNeeds<Works[number]>;

export const workWith =
	<Session extends Right, Person>(session: Session) =>
	<
		const Name extends string,
		R extends Right,
		const Fields extends Schema.Struct.Fields = Record<never, never>,
		const G extends keyof Gives = 'text'
	>(
		name: Name,
		options: {
			readonly right: R;
			readonly title?: string;
			readonly submit?: string;
			readonly input?: Fields & { readonly id?: never };
			readonly gives?: G;
		}
	): WorkClass<Name, Session, Person, R, Fields, G> => {
		const { right, title = wordsOf(name), submit, input = {}, gives = 'text' } = options;
		const command = beginsWith(
			name,
			[session, right],
			input,
			[],
			FOR_TOOLS
				? `${title}, in the background. Give the run an id that is not in use, such as a new UUID, and ask PilasterRunAnswer with it until it has ended, then PilasterResult for its ${gives}.`
				: ''
		);
		if (CHECKED) {
			const file = fileTakenIn(command);
			if (file !== undefined)
				refuse(
					`${name} takes a file in ${file}, and no record would keep it. Take the id of its record`
				);
			const secret = secretTakenIn(command);
			if (secret)
				refuse(
					`${name} takes a secret in ${secret.field}, and a run keeps what a person typed for 7 days. Take the id of the record that holds it`
				);
		}
		const works = Context.Service<WorkOf<Name>, Work>()(`source-domain/Work/${name}`);
		return Object.assign(
			Action(name, {
				command,
				right,
				title,
				submit,
				given: { id: NewId }
			} as never) as AnyAction,
			{
				gives,
				works,
				toLayer: (work: Effect.Effect<Work>) => Layer.effect(works, work)
			}
		) as unknown as WorkClass<Name, Session, Person, R, Fields, G>;
	};
