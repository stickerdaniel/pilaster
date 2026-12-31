import * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { type RecordSchema, type Right } from '#repo/core/internal';
import type * as GapLive from './gap-live.ts';
import { late } from './late.ts';
import type { Holds } from './named.ts';
import type { Ordering } from './ordering.ts';
import type * as StandingOf from './standing-of.ts';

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
	current: Schema.NullOr(Schema.String),
	parent: Schema.NullOr(Schema.String)
});
export type Gap = typeof Gap.Type;

export class Standing extends Domain.RequestContext<Standing>()(
	'source-domain/Standing',
	Schema.Struct({
		revision: Schema.NullOr(Schema.Int),
		lost: Schema.Array(Lost),
		gone: Schema.Array(Gone),
		gap: Schema.optionalKey(Schema.NullOr(Gap))
	})
) {}

export interface Asked {
	readonly aggregate: () => Domain.Aggregate.Any;
	readonly schema: RecordSchema;
	readonly holds: Holds;
}

export interface Placing extends Asked {
	readonly shown: RecordSchema;
	readonly ordering: Ordering;
}

export type Input = { readonly id: string } & { readonly [input in string]?: unknown };

export type StandingFor = (person: unknown, input: Input) => Effect.Effect<typeof Standing.Service>;

export const standings = new WeakMap<object, StandingFor>();

const readLate = <Module>(
	load: () => Promise<Module>,
	make: (module: Module) => StandingFor
): StandingFor => {
	const standing = late(load, make);
	return (person, input) => Effect.flatMap(standing, (read) => read(person, input));
};

const standingModule = (): Promise<typeof StandingOf> => import('./standing-of.ts');
const gapModule = (): Promise<typeof GapLive> => import('./gap-live.ts');

export const standingFor = (asked: Asked) =>
	readLate(standingModule, ({ standingOf }) => standingOf(asked));
export const goneFor = (asked: Asked) => readLate(standingModule, ({ goneOf }) => goneOf(asked));
export const gapFor = (placing: Placing) => readLate(gapModule, ({ gapOf }) => gapOf(placing));

export class Standings extends RpcMiddleware.Service<Standings, { provides: Standing }>()(
	'source-domain/Standings'
) {}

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

export const rightsIn = (middleware: readonly Right[]) =>
	middleware.filter((each) => each !== Standings);

export const withStanding =
	(command: object, person: unknown, input: Input) =>
	<A, E, R>(send: Effect.Effect<A, E, R>) => {
		const read = standings.get(command);
		if (!read) return send;
		return Effect.flatMap(read(person, input), (standing) =>
			Effect.provideService(send, Standing, standing)
		);
	};
