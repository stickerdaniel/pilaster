import type { Right } from 'pilaster';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { recordsOf } from 'pilaster/domain';
import { CurrentPerson, SignedIn } from './session.ts';

export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
export class Office extends RpcMiddleware.Service<Office, { requires: CurrentPerson }>()('Office', {
	error: NotAllowed
}) {}

export const holds =
	({ role }: typeof CurrentPerson.Service) =>
	(right: Right) =>
		right === Office ? role === 'office' : true;

export const OfficeLive = Layer.succeed(Office, (effect) =>
	Effect.flatMap(CurrentPerson, (person) => (holds(person)(Office) ? effect : new NotAllowed()))
);

export const Records = recordsOf({ session: SignedIn, person: CurrentPerson, holds });
