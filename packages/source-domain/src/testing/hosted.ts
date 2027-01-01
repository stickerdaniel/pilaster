import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';

class Nobody extends Domain.Model('Nobody', { aggregates: [] }) {}

export const Hosted = Context.Reference<Domain.Model.Any>('source-domain/testing/Hosted', {
	defaultValue: () => Nobody
});
