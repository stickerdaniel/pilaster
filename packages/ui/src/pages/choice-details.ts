import {
	actionsOf,
	decodedIn,
	inputOutlinesOf,
	relationsOf,
	type AnyResource,
	type Offers
} from '#repo/core/internal';
import type { Choices } from '#repo/fields/internal';
import type { Setup } from './kit.ts';

const targetOf = (resources: readonly AnyResource[], asker: AnyResource, field: string) => {
	const { schema } = asker;
	const own = relationsOf(schema)
		.find((each) => each.field === field)
		?.relation();
	const relation =
		own ??
		actionsOf(asker)
			.flatMap((action) => inputOutlinesOf(action, schema))
			.find(({ id }) => id === field)?.relation;
	return resources.find((resource) => resource.schema === relation);
};

export const withDetails = (
	resources: readonly AnyResource[],
	bound: Setup['bound'],
	asker: AnyResource,
	field: string,
	{ entries, complete }: Offers
): Choices => {
	const target = targetOf(resources, asker, field);
	const subtitle = target?.subtitle;
	return {
		entries: entries.map(({ detail, ...entry }) => {
			if (detail === undefined || !target || subtitle === undefined) return entry;
			const value = decodedIn(target, subtitle, detail) as never;
			return { ...entry, detail: bound.field(target, subtitle).text({ value }) };
		}),
		complete
	};
};
