import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { CHECKED, refuse, type RecordSchema, type Right } from '#repo/core/internal';
import type * as GapLive from './gap-live.ts';
import type * as HeldLive from './held-live.ts';
import { late } from './late.ts';
import type { Holds } from './named.ts';
import type { Ordering } from './ordering.ts';
import { HOLDER } from './refusals.ts';
import type * as StandingOf from './standing-of.ts';
import type { RecordStore } from './store.ts';
import type { Sole } from './taken.ts';
import type * as TakenLive from './taken-live.ts';

const Lost = Schema.Struct({
	field: Schema.String,
	id: Schema.String,
	isGone: Schema.Boolean,
	isSeen: Schema.Boolean
});
export type Lost = typeof Lost.Type;

const Gone = Schema.Struct({ field: Schema.String, id: Schema.String });
export type Gone = typeof Gone.Type;

const Gap = Schema.Struct({
	previous: Schema.NullOr(Schema.String),
	next: Schema.NullOr(Schema.String),
	parent: Schema.NullOr(Schema.String)
});
export type Gap = typeof Gap.Type;

const Held = Schema.Struct({
	record: Schema.String,
	field: Schema.String,
	id: Schema.String,
	followed: Schema.String,
	has: Schema.Record(Schema.String, Schema.Boolean)
});
export type Held = typeof Held.Type;

const TakenSeen = Schema.Struct({
	place: Schema.String,
	turn: Schema.Int,
	beside: Schema.Array(Schema.String),
	refusal: Schema.NullOr(Schema.Struct(HOLDER))
});
export type TakenSeen = typeof TakenSeen.Type;

export class Standing extends Domain.RequestContext<Standing>()(
	'source-domain/Standing',
	Schema.Struct({
		revision: Schema.NullOr(Schema.Int),
		lost: Schema.Array(Lost),
		gone: Schema.Array(Gone),
		gap: Schema.optionalKey(Schema.NullOr(Gap)),
		held: Schema.optionalKey(Schema.Array(Held)),
		taken: Schema.optionalKey(Schema.Array(TakenSeen)),
		made: Schema.optionalKey(Schema.Array(Schema.String))
	})
) {}

export interface Asked {
	readonly aggregate: () => Domain.Aggregate.Any;
	readonly schema: RecordSchema;
	readonly holds: Holds;
}

export interface Offering extends Asked {
	readonly shown: RecordSchema;
	readonly creates?: (input: Input) => readonly Input[];
}

export interface Placing extends Asked {
	readonly shown: RecordSchema;
	readonly ordering: Ordering;
}

export interface Taking extends Asked {
	readonly shown: RecordSchema;
	readonly unique: readonly Sole[];
}

export type Sending = 'create' | 'update' | Domain.Command.Any;

export type Input = { readonly id: string } & { readonly [input in string]?: unknown };

export type StandingFor = (
	person: unknown,
	input: Input
) => Effect.Effect<typeof Standing.Service, never, RecordStore>;

export const standings = new WeakMap<object, StandingFor>();

const readLate = <Module>(
	load: () => Promise<Module>,
	make: (module: Module) => StandingFor
): StandingFor => {
	const standing = late(load, make);
	return (person, input) => Effect.flatMap(standing, (read) => read(person, input));
};

const standingModule = (): Promise<typeof StandingOf> => import('./standing-of.ts');
const heldModule = (): Promise<typeof HeldLive> => import('./held-live.ts');
const gapModule = (): Promise<typeof GapLive> => import('./gap-live.ts');
const takenModule = (): Promise<typeof TakenLive> => import('./taken-live.ts');

export const standingFor = (asked: Asked) =>
	readLate(standingModule, ({ standingOf }) => standingOf(asked));
export const goneFor = (asked: Asked) => readLate(standingModule, ({ goneOf }) => goneOf(asked));
export const heldFor = (offering: Offering) =>
	readLate(heldModule, ({ heldOf }) => heldOf(offering));
export const takenFor = (taking: Taking, sending: Sending) =>
	readLate(takenModule, ({ takenOf }) => takenOf(taking, sending));
export const gapFor = (placing: Placing) => readLate(gapModule, ({ gapOf }) => gapOf(placing));

export class Standings extends RpcMiddleware.Service<Standings, { provides: Standing }>()(
	'source-domain/Standings'
) {}
if (CHECKED)
	Object.assign(
		Standings,
		Context.Reference(Standings.key, {
			defaultValue: () =>
				refuse(
					'The server has no resources.guards, and its commands read other records before they save. Provide resources.guards beside the layer of the model'
				)
		})
	);

export const guardsWith = (asking: Context.Key<unknown, unknown>) =>
	Layer.unwrap(
		Effect.map(
			Effect.promise(() => import('./standing-of.ts')),
			({ guardsOf }) => guardsOf(asking)
		)
	);

export const needsStanding = <C extends { readonly rpc: object }>(
	command: C,
	read: StandingFor
): C => {
	standings.set(command, read);
	standings.set(command.rpc, read);
	return command;
};

export const together =
	(...reads: readonly StandingFor[]): StandingFor =>
	(person, input) =>
		Effect.map(
			Effect.forEach(reads, (read) => read(person, input)),
			(found) => ({
				revision: null,
				lost: [],
				gone: found.flatMap(({ gone }) => gone),
				held: found.flatMap(({ held = [] }) => held),
				taken: found.flatMap(({ taken = [] }) => taken),
				made: found.flatMap(({ made = [] }) => made)
			})
		);

export const rightsIn = (middleware: readonly Right[]) =>
	middleware.filter((each) => each !== Standings);

export const STILL_FILLS = new Error('The server still fills the list');

export const WhileFilling = Context.Reference<'waits' | 'pauses' | 'passes'>(
	'source-domain/WhileFilling',
	{ defaultValue: () => 'waits' }
);

export const withStanding =
	(command: object, person: unknown, input: Input) =>
	<A, E, R>(send: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | RecordStore> => {
		const read = standings.get(command);
		if (!read) return send;
		return Effect.flatMap(read(person, input), (standing) =>
			Effect.provideService(send, Standing, standing)
		);
	};
