import {
	checkAsked,
	checkOffered,
	lensOn,
	narrowedOf,
	refuse,
	repeatedIn,
	type RecordSchema
} from '#repo/core/internal';
import type { LensOver } from './lens.ts';
import { originOf, type Listed } from './origin.ts';

export const checkLenses = ({ origin: { aggregate }, resource }: Listed) => {
	const whole = resource();
	const { resourceName } = whole;
	const twice = repeatedIn(whole.lenses.map(({ lensId }) => lensId));
	if (twice) refuse(`Two lenses of ${resourceName} are named ${twice}`);
	for (const lens of narrowedOf(whole) as ReadonlyArray<LensOver<RecordSchema>>) {
		const { kind, lensId, from } = lens;
		if (kind !== 'Lens')
			refuse(
				`A lens of ${resourceName} is no lens. A spread copies nothing from a class, so declare it with Records.Lens`
			);
		const { aggregate: other } = originOf(from);
		if (other !== aggregate)
			refuse(
				`The lens ${lensId} shows records of ${other.aggregateName}, and ${resourceName} those of ${aggregate.aggregateName}. Add the lens to the resource of ${other.aggregateName}`
			);
		checkOffered(whole, lens);
		checkAsked(lensId, lensOn(whole, lens));
	}
};
