import type * as Domain from '@alchemy.run/domain';
import { refuse } from '#repo/core/internal';
import { holdingOf, type Deletion } from './deletion.ts';

interface Reader {
	readonly name: string;
	readonly from: readonly unknown[];
	readonly hears: (tag: string) => boolean;
}

const viewReader =
	(aggregateName: string) =>
	(view: Domain.View.Any): Reader => {
		const { from, evolve, emit } = view.definition as {
			readonly from: readonly unknown[];
			readonly evolve?: object;
			readonly emit?: object;
		};
		const heard = [evolve, emit].flatMap((handlers) => Object.keys(handlers ?? {}));
		return {
			name: view.viewName,
			from,
			hears: (tag) => heard.includes(aggregateName) || heard.includes(tag)
		};
	};

const projectionReader = (projection: Domain.Projection.Any): Reader => {
	const { from, on } = projection.definition;
	return {
		name: projection.projectionName,
		from,
		hears: (tag) => on.some((event) => event.tag === tag)
	};
};

export const checkDeletions = ({ apiName, model }: Domain.Api.Any) => {
	const { aggregates, policies = [], rewrites = [], projections, views } = model.definitions;
	for (const aggregate of aggregates) {
		if (!('Emptied' in aggregate)) continue;
		const { aggregateName } = aggregate;
		const deletion = aggregate as unknown as Deletion;
		const missing = [
			['policies', `${aggregateName}Erasure`, policies.map(({ policyName }) => policyName)],
			['rewrites', `Erase${aggregateName}`, rewrites.map(({ rewriteName }) => rewriteName)],
			[
				'projections',
				`${aggregateName}Deletions`,
				projections.map(({ projectionName }) => projectionName)
			]
		] as const;
		for (const [part, name, held] of missing)
			if (!held.includes(name))
				refuse(
					`The model of ${apiName} lacks ${name}, so the values of a deleted ${aggregateName} would stay. Keep what Records.all returned beside your own: ${part}: [...resources.${part}, Own]`
				);
		const readers = [...projections.map(projectionReader), ...views.map(viewReader(aggregateName))];
		const holding = holdingOf(aggregate, deletion);
		for (const { name, from, hears } of readers) {
			const heard = from.includes(aggregate) && holding.find(({ tag }) => hears(tag));
			if (heard && !hears(deletion.Emptied.tag))
				refuse(
					`${name} reads ${heard.tag}, and a deletion puts ${deletion.Emptied.tag} in its place. Let ${name} hear ${deletion.Emptied.tag} too, so that it lets go of the values of a deleted ${aggregateName}`
				);
		}
	}
};
