import { checkAsked, lensOn, refuse, repeatedIn, type RecordSchema } from '#repo/core/internal';
import type { LensOver } from './lens.ts';
import { originOf, type Listed } from './origin.ts';

export const checkLenses = ({ origin: { aggregate }, resource }: Listed) => {
	const whole = resource();
	const { resourceName, actions } = whole;
	const lenses = whole.lenses as ReadonlyArray<LensOver<RecordSchema>>;
	const twice = repeatedIn(lenses.map(({ lensId }) => lensId));
	if (twice) refuse(`Two lenses of ${resourceName} are named ${twice}`);
	for (const lens of lenses) {
		const { kind, lensId, from, actions: offered = [] } = lens;
		if (kind !== 'Lens')
			refuse(
				`A lens of ${resourceName} is no lens. A spread copies nothing from a class, so declare it with Records.Lens`
			);
		const { aggregate: other } = originOf(from);
		if (other !== aggregate)
			refuse(
				`The lens ${lensId} shows records of ${other.aggregateName}, and ${resourceName} those of ${aggregate.aggregateName}. Add the lens to the resource of ${other.aggregateName}`
			);
		const stranger = offered.find(
			({ actionName }) => !actions.some((action) => action.actionName === actionName)
		);
		if (stranger)
			refuse(
				`The lens ${lensId} offers ${stranger.actionName}, which is no action of ${resourceName}. Add it to the actions of the resource`
			);
		checkAsked(lensId, lensOn(whole, lens));
	}
};
