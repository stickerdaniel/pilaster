import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type * as Schema from 'effect/Schema';
import { Query } from 'effect/ui';
import {
	actionsOf,
	Behind,
	decodedIn,
	inputOutlinesOf,
	relationsOf,
	type AnyResource,
	type Offers,
	type SourceOf
} from '#repo/core/internal';
import { ChoicesUnread, ReadChoices, type Choices } from '#repo/fields/internal';
import { isFinal, queriesOf } from '../resource/resource-queries.ts';
import { Caller } from '../session/sessions.ts';
import { lineText, type Setup } from './kit.ts';

const timesLeft = Effect.gen(function* () {
	const signals = [yield* Query.Visibility, yield* Query.Connectivity];
	let count = 0;
	yield* Effect.forEach(signals, ({ subscribe }) =>
		Effect.acquireRelease(
			Effect.sync(() =>
				subscribe((value) => {
					if (!value) count += 1;
				})
			),
			(release) => Effect.sync(release)
		)
	);
	return () => count;
});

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

const readerOf = Effect.fnUntraced(function* ({ panel: { resources }, bound }: Setup) {
	const { whileSignedIn } = yield* Caller;
	const left = yield* timesLeft;
	const sources = yield* Effect.context<SourceOf<string>>();
	const earlier = new Map<string, Choices>();
	const asked = new Map<string, number>();
	let current = '';
	let repeats = 0;

	const withDetails = Effect.fnUntraced(function* (
		asker: AnyResource,
		field: string,
		{ entries, complete }: Offers
	) {
		const target = targetOf(resources, asker, field);
		const subtitle = target?.subtitle;
		const isReady =
			target !== undefined &&
			subtitle !== undefined &&
			(yield* Effect.isSuccess(Effect.tryPromise(() => bound.load(target, [subtitle]))));
		const lineOf = (detail: Schema.Json | undefined) => {
			if (detail === undefined || !isReady) return '';
			const field = bound.field(target, subtitle);
			if (field.relation) return typeof detail === 'string' ? detail : '';
			const value = Option.liftThrowable(decodedIn)(target, subtitle, detail);
			return lineText(field, Option.getOrUndefined(value));
		};
		const told: Choices = {
			entries: entries.map(({ detail, ...entry }) => {
				const line = lineOf(detail);
				return line === '' ? entry : { ...entry, detail: line };
			}),
			complete
		};
		return told;
	});

	return ({
		resource,
		form,
		field,
		search,
		follows,
		other,
		chosen
	}: typeof ReadChoices.args.Type) => {
		const asker = resources.find(({ resourceName }) => resourceName === resource);
		if (!asker) return Effect.fail(new ChoicesUnread({ refused: true }));
		const source = Context.get(sources, queriesOf(asker).Source);
		if (current !== `${resource} ${form}`) {
			earlier.clear();
			asked.clear();
		}
		current = `${resource} ${form}`;
		const place = JSON.stringify([field, follows]);
		const question = JSON.stringify([field, follows, search, other, chosen]);
		if (asked.get(question) === left()) repeats += 1;
		asked.set(question, left());
		const stillOffered = (found: Choices) => {
			if (search !== '' || chosen !== undefined || Object.keys(follows ?? {}).length === 0)
				return found;
			const offered = found.entries.length === 0 ? (earlier.get(place) ?? found) : found;
			earlier.set(place, offered);
			return offered;
		};
		return whileSignedIn(
			source.choices(field as never, {
				search,
				values: (follows ?? {}) as never,
				fits: follows !== undefined,
				...(form !== undefined && { form: `${resource} ${form} ${left()} ${repeats}` }),
				...(other !== undefined && { other }),
				...(chosen !== undefined && { chosen })
			})
		).pipe(
			Effect.provideService(Behind, form === undefined ? () => {} : undefined),
			Effect.flatMap((offers) => withDetails(asker, field, offers)),
			Effect.map(stillOffered),
			Effect.mapError((failure) => new ChoicesUnread({ refused: isFinal(failure) }))
		);
	};
});

export const choicesFrom = (setup: Setup) => ReadChoices.toLayer(readerOf(setup));
