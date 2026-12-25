import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { connect } from '#repo/source-domain';
import { Caller } from '#repo/ui';
import { carry } from './acting.ts';
import { DemoApi } from './demo.ts';

export const demo = connect(DemoApi);

export class ApiUrl extends Context.Service<ApiUrl, string>()('demo/ApiUrl') {}

export const DemoClient = Layer.unwrap(
	Effect.gen(function* () {
		const { token } = yield* Caller;
		return DemoApi.layerClientHttp(yield* ApiUrl).pipe(Layer.provide(carry(token)));
	})
);
