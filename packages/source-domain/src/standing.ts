import * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { idsIn, outlineOf, refuse, type RecordSchema, type Right } from '#repo/core/internal';
import { chosenFrom } from './origin.ts';
import { isShownTo, type Holds } from './references.ts';
import type { AnyRecord } from './sight.ts';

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

interface Held {
	readonly record: AnyRecord & { readonly revision: number };
}

interface Host {
	readonly get: (id: string) => Effect.Effect<unknown>;
}

interface Asked {
	readonly aggregate: () => Domain.Aggregate.Any;
	readonly schema: RecordSchema;
	readonly holds: Holds;
}

type StandingFor = (person: unknown, id: string) => Effect.Effect<typeof Standing.Service>;

const standings = new WeakMap<object, StandingFor>();

const hostOf = (aggregate: Domain.Aggregate.Any) =>
	Effect.flatMap(Effect.serviceOption(aggregate as unknown as Context.Key<never, Host>), (host) =>
		host._tag === 'Some'
			? Effect.succeed(host.value)
			: Effect.die(new Error(`Nobody can read ${aggregate.aggregateName} here`))
	);

export const standingFor =
	({ aggregate, schema, holds }: Asked): StandingFor =>
	(person, id) =>
		Effect.gen(function* () {
			const own = aggregate();
			const held = (yield* (yield* hostOf(own)).get(id)) as Held | null;
			if (!held) return { revision: null, lost: [] };
			const { record } = held;
			const named = Object.entries(schema.fields).flatMap(([field, each]) => {
				const { relation } = outlineOf(field, each);
				if (!relation) return [];
				const target = chosenFrom(relation, `The field ${field} of ${own.aggregateName}`);
				const value = record[field];
				const ids = typeof value === 'string' ? [value] : idsIn(value);
				return ids.filter((each) => each !== '').map((id) => ({ field, id, target }));
			});
			const found = yield* Effect.forEach(
				named,
				({ field, id, target }) =>
					Effect.gen(function* () {
						const { origin } = target;
						const state = yield* (yield* hostOf(origin.aggregate)).get(id);
						const stored = origin.storedIn(state);
						if (stored && matches(origin.choosable, stored)) return [];
						const isSeen = isShownTo(holds, person, target, state);
						return [{ field, id, isGone: stored === null, isSeen }];
					}),
				{ concurrency: 8 }
			);
			return { revision: record.revision, lost: found.flat() };
		});

export class Standings extends RpcMiddleware.Service<Standings, { provides: Standing }>()(
	'source-domain/Standings'
) {}

export const guardsWith = (asking: Context.Key<unknown, unknown>) =>
	Layer.effect(
		Standings,
		Effect.map(
			Effect.context<never>(),
			(hosts) =>
				(effect, { rpc, payload }) =>
					Effect.gen(function* () {
						const person = yield* asking as Context.Key<never, unknown>;
						const { id } = (payload as { readonly input: { readonly id: string } }).input;
						const read = standings.get(rpc) ?? refuse(`${rpc._tag} refers to no record`);
						const standing = yield* Effect.provideContext(read(person, id), hosts);
						return yield* Effect.provideService(effect, Standing, standing);
					})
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

export const standingNow = (tag: string, revision: number) =>
	Effect.flatMap(Effect.serviceOption(Standing), (standing) => {
		if (standing._tag === 'None')
			return refuse(
				`${tag} came without the state of the records that it refers to. Provide Standings, or send it through the Api of the model`
			);
		return standing.value.revision === revision
			? Effect.succeed(standing.value.lost)
			: Effect.die(
					new Error(`${tag} read revision ${standing.value.revision}, and it is ${revision}`)
				);
	});
