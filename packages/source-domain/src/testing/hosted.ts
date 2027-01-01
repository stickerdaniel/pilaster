import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';

export class Nobody extends Domain.Model('Nobody', { aggregates: [] }) {}

export const Hosted = Context.Reference<Domain.Model.Any>('source-domain/testing/Hosted', {
	defaultValue: () => {
		throw new Error(
			'This test opens Postgres without a model. Add Effect.provideService(Hosted, <your Api>.model)'
		);
	}
});
