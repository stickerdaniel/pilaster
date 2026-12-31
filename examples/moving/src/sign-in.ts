import * as Layer from 'effect/Layer';
import { SessionEnded, SignedIn } from './session.ts';

export const SignedInLive = Layer.succeed(SignedIn, () => new SessionEnded());
