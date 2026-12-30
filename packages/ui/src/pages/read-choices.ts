import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as Schema from 'effect/Schema';
import {
	actionsOf,
	decodedIn,
	inputOutlinesOf,
	relationsOf,
	type AnyResource,
	type Offers,
	type SourceOf
} from '#repo/core/internal';
import { ChoicesUnread, type Choices } from '#repo/fields/internal';
import { isFinal, queriesOf } from '../resource/resource-queries.ts';
import type { Caller } from '../session/sessions.ts';
import type { Setup } from './kit.ts';

interface Asked {
	readonly resource: string;
	readonly form: string;
	readonly field: string;
	readonly search: string;
	readonly follows: { readonly [id: string]: Schema.Json };
}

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

export const readerOf = (
	{ panel: { resources }, bound }: Pick<Setup, 'panel' | 'bound'>,
	{ whileSignedIn }: Caller['Service'],
	sources: Context.Context<SourceOf<string>>,
	left: () => number
) => {
	const earlier = new Map<string, Choices>();
	let current = '';

	const withDetails = (asker: AnyResource, field: string, { entries, complete }: Offers) => {
		const target = targetOf(resources, asker, field);
		const subtitle = target?.subtitle;
		const told: Choices = {
			entries: entries.map(({ detail, ...entry }) => {
				if (detail === undefined || !target || subtitle === undefined) return entry;
				const value = decodedIn(target, subtitle, detail) as never;
				return { ...entry, detail: bound.field(target, subtitle).text({ value }) };
			}),
			complete
		};
		return told;
	};

	return ({ resource, form, field, search, follows }: Asked) => {
		const asker = resources.find(({ resourceName }) => resourceName === resource);
		if (!asker) return Effect.fail(new ChoicesUnread({ refused: true }));
		const source = Context.get(sources, queriesOf(asker).Source);
		if (current !== `${resource} ${form}`) earlier.clear();
		current = `${resource} ${form}`;
		const asked = JSON.stringify([field, follows]);
		const stillOffered = (found: Choices) => {
			if (search !== '' || Object.keys(follows).length === 0) return found;
			const offered = found.entries.length === 0 ? (earlier.get(asked) ?? found) : found;
			earlier.set(asked, offered);
			return offered;
		};
		return whileSignedIn(
			source.choices(field as never, {
				search,
				values: follows as never,
				form: `${resource} ${form} ${left()}`
			})
		).pipe(
			Effect.map((offers) => stillOffered(withDetails(asker, field, offers))),
			Effect.mapError((failure) => new ChoicesUnread({ refused: isFinal(failure) }))
		);
	};
};
