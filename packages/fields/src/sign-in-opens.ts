import * as Context from 'effect/Context';
import * as Stream from 'effect/Stream';

export const SignInOpens = Context.Reference<Stream.Stream<void>>('fields/SignInOpens', {
	defaultValue: () => Stream.never
});
