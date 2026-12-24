import type * as Effect from 'effect/Effect';
import type * as Option from 'effect/Option';
import type * as Schema from 'effect/Schema';
import type * as Stream from 'effect/Stream';
import type { AnyAction, InputOf, RejectionOf } from './action.ts';
import type { Filtered, Listing } from './address.ts';
import type { Availability } from './availability.ts';
import type { Response } from './description.ts';
import type { FieldOf, RecordOf } from './record.ts';
import type { AnyResource } from './resource.ts';
import type { Command, KeyOf, Right } from './right.ts';

type ActionOf<R extends AnyResource> = Extract<
	R['create'] | R['update'] | R['actions'][number],
	AnyAction
>;

type Blocks<A extends AnyAction> = Extract<
	RejectionOf<A['command']>,
	{ readonly _tag: A['blockedBy'][number] }
>;

type AvailabilityOf<A extends AnyAction> = {
	readonly [Each in A as Each['actionName']]: Availability<Blocks<Each>>;
};

type OnRecord<A extends AnyAction> = A extends { readonly on: undefined } ? never : A;

export interface Row<R extends AnyResource> {
	readonly record: RecordOf<R['schema']>;
	readonly labels: { readonly [Field in FieldOf<R['schema']>]?: string };
	readonly available: AvailabilityOf<OnRecord<ActionOf<R>>>;
}

export interface Page<R extends AnyResource> {
	readonly entries: ReadonlyArray<Row<R>>;
	readonly previous: string | null;
	readonly next: string | null;
}

export interface Choices {
	readonly entries: ReadonlyArray<{ readonly id: string; readonly label: string }>;
	readonly complete: boolean;
}

type Denied<R extends Right> = R extends Right
	? { readonly _tag: 'Denied'; readonly right: KeyOf<R>; readonly error: R['error']['Type'] }
	: never;

interface Unknown {
	readonly _tag: 'Unknown';
}

export type ReadFailure<R extends AnyResource, Of extends 'list' | 'record'> =
	Denied<R['right'][Of]> | Unknown | { readonly _tag: 'TimedOut' };

export type ListFailure<R extends AnyResource> =
	ReadFailure<R, 'list' | 'record'> | { readonly _tag: 'CursorRefused' };

export type RunFailure<A extends AnyAction> =
	| Denied<A['right']>
	| Unknown
	| { readonly _tag: 'Rejected'; readonly rejection: RejectionOf<A['command']> };

export interface Answer<C extends Command, Receipt> {
	readonly reply: C['reply'] extends Schema.Constraint ? C['reply']['Type'] : void;
	readonly response: Response;
	readonly receipt: Receipt;
}

interface After<Receipt> {
	readonly atLeast?: Receipt;
}

export interface Source<R extends AnyResource, Receipt> {
	readonly list: (
		listing: Listing<R>,
		options: After<Receipt> & { readonly cursor: string | null }
	) => Effect.Effect<Page<R>, ListFailure<R>>;
	readonly total: (
		filtered: Filtered<R>,
		options: After<Receipt>
	) => Effect.Effect<number, ReadFailure<R, 'list'>>;
	readonly lastPage: (
		listing: Listing<R>,
		options: After<Receipt>
	) => Effect.Effect<string | null, ReadFailure<R, 'list'>>;
	readonly get: (
		id: string,
		options: After<Receipt>
	) => Effect.Effect<Option.Option<Row<R>>, ReadFailure<R, 'record'>>;
	readonly watch?: (id: string) => Stream.Stream<Option.Option<Row<R>>, ReadFailure<R, 'record'>>;
	readonly available: Effect.Effect<
		AvailabilityOf<Exclude<ActionOf<R>, OnRecord<ActionOf<R>>>>,
		ReadFailure<R, 'list'>
	>;
	readonly choices: (
		field: FieldOf<R['schema']>,
		asked: { readonly search: string; readonly values: Partial<RecordOf<R['schema']>> }
	) => Effect.Effect<Choices, ReadFailure<R, 'record'>>;
	readonly run: <A extends ActionOf<R>>(
		action: A,
		input: InputOf<A['command']>,
		options: { readonly commandId: string }
	) => Effect.Effect<Answer<A['command'], Receipt>, RunFailure<A>>;
}
