import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Query } from 'effect/ui';
import { PanelSource, SearchAnswer, type AnyResource } from '#repo/core/internal';
import { Caller } from '../session/sessions.ts';
import { findIn } from './own-search.ts';
import { PanelUnread } from './panel-queries.ts';

const SOON = '2 seconds';

export class ReadSearch extends Query.Service<ReadSearch>()('ui/ReadSearch', {
	args: { term: Schema.String, only: Schema.NullOr(Schema.String) },
	success: Schema.Struct({ term: Schema.String, ...SearchAnswer.fields }),
	error: PanelUnread,
	staleTime: 0,
	refetchInterval: (result, { only }) =>
		AsyncResult.isFailure(result) && only === null ? SOON : undefined
}) {}

export class SearchAgain extends Command.Service<SearchAgain>()('ui/SearchAgain', {
	args: { term: Schema.String, only: Schema.String }
}) {}

export const searchQueries = (
	searchable: readonly AnyResource[],
	load: (resource: string) => Promise<void>
) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const search = Option.getOrUndefined(yield* Effect.serviceOption(PanelSource))?.search;
			const { whileSignedIn } = yield* Caller;
			const cache = yield* Query.Cache;
			const own = yield* Effect.forEach(
				searchable.filter(({ resourceName }) => !search?.resources.includes(resourceName)),
				(resource) => Effect.map(findIn(resource), (find) => ({ resource, find }))
			);
			return Layer.mergeAll(
				ReadSearch.toLayer(
					Effect.fnUntraced(function* (asked) {
						const { term, only } = asked;
						const among = own.filter(
							({ resource }) => only === null || only === resource.resourceName
						);
						const isServed = search !== undefined && (only === null || among.length === 0);
						const answers = yield* Effect.all(
							[
								...(isServed
									? [Effect.mapError(whileSignedIn(search.find(asked)), () => new PanelUnread())]
									: []),
								...among.map(({ find }) => find(asked))
							],
							{ concurrency: 'unbounded' }
						);
						const groups = answers.flatMap((answer) => answer.groups);
						yield* Effect.promise(() => Promise.all(groups.map(({ resource }) => load(resource))));
						return {
							term,
							groups,
							unanswered: answers.flatMap(({ unanswered }) => unanswered)
						};
					})
				),
				SearchAgain.toLayer((asked) =>
					Effect.provideService(ReadSearch.invalidate(asked), Query.Cache, cache)
				)
			);
		})
	);
