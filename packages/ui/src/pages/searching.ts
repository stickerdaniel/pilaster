import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Option from 'effect/Option';
import type { Component, Query } from 'effect/ui';
import { ReadSearch } from '../resource/search-queries.ts';
import { beginsWith } from '../resource/own-search.ts';
import type { Entry } from './kit.ts';
import { routeTo, type AnyRoutes } from './routes.ts';

const FEWEST_LETTERS = 2;

type Answer = Query.Result<typeof ReadSearch>;

interface Results {
	readonly found: Answer;
	readonly alone: Component.KeyedResults<typeof ReadSearch>;
}

export interface Searching {
	readonly stands: 'idle' | 'asking' | 'failed' | 'answered';
	readonly term: string;
	readonly groups: ReadonlyArray<{
		readonly resource: string;
		readonly title: string;
		readonly count: number;
		readonly hits: ReadonlyArray<{
			readonly id: string;
			readonly title: string;
			readonly href: string;
		}>;
		readonly all: { readonly text: string; readonly href: string } | null;
	}>;
	readonly unanswered: ReadonlyArray<{
		readonly resource: string;
		readonly title: string;
		readonly isAsking: boolean;
	}>;
}

const askedWith = (typed: string) => {
	const term = typed.trim();
	return [...term].length < FEWEST_LETTERS ? undefined : { term, only: null };
};

const answerTo = (typed: string, found: Answer) =>
	Option.filter(AsyncResult.value(found), ({ term }) => term === askedWith(typed)?.term);

export const searchingOf = (entries: ReadonlyMap<string, Entry>, routes: AnyRoutes) => {
	const hrefTo = (...to: Parameters<typeof routeTo>) => routes.print(routes.make(routeTo(...to)));

	const groupOf = (
		term: string,
		{ resource, count, hits }: Option.Option.Value<ReturnType<typeof answerTo>>['groups'][number]
	): Searching['groups'] => {
		const entry = entries.get(resource);
		if (!entry) return [];
		return [
			{
				resource,
				title: entry.title,
				count,
				hits: hits.map(({ id, title }) => ({
					id,
					title: title ?? id,
					href: hrefTo(resource, 'record', { id })
				})),
				all:
					count > hits.length
						? {
								text: `Show all ${count.toLocaleString('en')} ${entry.resource.noun.other}`,
								href: hrefTo(resource, 'list', { search: { search: term } })
							}
						: null
			}
		];
	};

	return {
		queries: {
			found: {
				query: ReadSearch,
				debounce: '200 millis' as const,
				args: ({ model }: { readonly model: { readonly term: string } }) => askedWith(model.term)
			},
			alone: {
				queryMany: ReadSearch,
				args: ({
					model,
					queries: { found }
				}: {
					readonly model: { readonly term: string };
					readonly queries: { readonly found: Answer };
				}) =>
					Option.match(answerTo(model.term, found), {
						onNone: () => [],
						onSome: ({ term, unanswered }) => unanswered.map((only) => ({ term, only }))
					})
			}
		},
		shown: (typed: string, { found, alone }: Results): Searching => {
			const asked = askedWith(typed);
			const answer = Option.getOrUndefined(AsyncResult.value(found));
			if (!asked) return { stands: 'idle', term: '', groups: [], unanswered: [] };
			const isFor = answer?.term === asked.term;
			const stands = isFor ? 'answered' : AsyncResult.isFailure(found) ? 'failed' : 'asking';
			if (!answer) return { stands, term: asked.term, groups: [], unanswered: [] };
			const { term, groups, unanswered } = answer;
			const names = [...entries.keys()];
			const first = groups
				.map((group) => ({
					group,
					begins: group.hits.some(({ title }) => beginsWith(title, term)) ? 0 : 1,
					at: names.indexOf(group.resource)
				}))
				.sort((a, b) => a.begins - b.begins || a.at - b.at)
				.map(({ group }) => group);
			const later = alone.map(({ args: { only }, result }) => ({
				only,
				result,
				answer: Option.getOrUndefined(AsyncResult.value(result))
			}));
			const came = later.flatMap(({ answer }) => answer?.groups ?? []);
			return {
				stands,
				term,
				groups: [...first, ...came].flatMap((group) => groupOf(term, group)),
				unanswered: unanswered.flatMap((resource) => {
					const entry = entries.get(resource);
					const alone = later.find(({ only }) => only === resource);
					const isAnswered = alone?.answer && alone.answer.unanswered.length === 0;
					return entry && !isAnswered
						? [{ resource, title: entry.title, isAsking: alone?.result.waiting ?? false }]
						: [];
				})
			};
		}
	};
};
