import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import type * as Admin from '#repo/core/internal';
import { recordsOf } from '../index.ts';

export const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	lacks: Schema.Array(Schema.String)
});
export type Someone = typeof Someone.Type;

export class Asker extends Domain.RequestContext<Asker>()('Events/Asker', Someone) {}
export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {
	right: Schema.String
}) {}
export const needs = { error: NotAllowed };
export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('SignedIn', {
	...needs,
	requiredForClient: true
}) {}
export class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()(
	'MayOpen',
	needs
) {}
export class MayOpenRepairs extends RpcMiddleware.Service<MayOpenRepairs, { requires: Asker }>()(
	'MayOpenRepairs',
	needs
) {}
export class MayPlan extends RpcMiddleware.Service<MayPlan, { requires: Asker }>()(
	'MayPlan',
	needs
) {}

export const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.includes(key);
export const Records = recordsOf({ session: SignedIn, person: Asker, holds });

export const opens = { list: SignedIn, record: MayOpen };
export const guards = [SignedIn, MayPlan] as const;
export const Named = {
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty())
};
export const seldom = <const F extends string>(field: F) => ({
	hidden: ({ person }: { readonly person: Someone }) => person.lacks.includes(`see ${field}`),
	readOnly: ({ person }: { readonly person: Someone }) => person.lacks.includes(`write ${field}`)
});

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		const asker = yield* Asker;
		return yield* holds(asker)(right) ? effect : new NotAllowed({ right: right.key });
	});

export const rightsOf = (people: ReadonlyMap<string, Someone>) =>
	Layer.mergeAll(
		Layer.succeed(SignedIn, (effect, { headers }) => {
			const asker = people.get(headers['person'] ?? '');
			return asker
				? Effect.provideService(effect, Asker, asker)
				: Effect.fail(new NotAllowed({ right: SignedIn.key }));
		}),
		Layer.succeed(MayOpen, allow(MayOpen)),
		Layer.succeed(MayOpenRepairs, allow(MayOpenRepairs)),
		Layer.succeed(MayPlan, allow(MayPlan)),
		Layer.succeed(Records.People, { now: (id) => Effect.succeed(people.get(id) ?? null) })
	);
