import * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { type RecordSchema, type Right } from '#repo/core/internal';
import { late } from './late.ts';
import type { Holds } from './named.ts';

const Lost = Schema.Struct({
	field: Schema.String,
	id: Schema.String,
	isGone: Schema.Boolean,
	isSeen: Schema.Boolean
});
export type Lost = typeof Lost.Type;

export class Standing extends Domain.RequestContext<Standing>()(
	'source-domain/Standing',
	Schema.Struct({ revision: Schema.NullOr(Schema.Int), lost: Schema.Array(Lost) })
) {}

export interface Asked {
	readonly aggregate: () => Domain.Aggregate.Any;
	readonly schema: RecordSchema;
	readonly holds: Holds;
}

export type StandingFor = (person: unknown, id: string) => Effect.Effect<typeof Standing.Service>;

export const standings = new WeakMap<object, StandingFor>();

export const standingFor = (asked: Asked): StandingFor => {
	const standing = late(
		() => import('./standing-of.ts'),
		({ standingOf }) => standingOf(asked)
	);
	return (person, id) => Effect.flatMap(standing, (read) => read(person, id));
};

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
	(command: object, person: unknown, id: string) =>
	<A, E, R>(send: Effect.Effect<A, E, R>) => {
		const read = standings.get(command);
		if (!read) return send;
		return Effect.flatMap(read(person, id), (standing) =>
			Effect.provideService(send, Standing, standing)
		);
	};
