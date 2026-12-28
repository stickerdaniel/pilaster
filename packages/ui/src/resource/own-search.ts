import * as Effect from 'effect/Effect';
import {
	labelIn,
	mayRead,
	seenBy,
	sourceServiceOf,
	textsOf,
	type AnyResource,
	type Right,
	type Row,
	type SearchAnswer
} from '#repo/core/internal';
import { Caller } from '../session/sessions.ts';
import { isFinal } from './resource-queries.ts';

const [MOST_HITS, READ] = [3, 5] as const;

export const searchableIn = (
	resources: readonly AnyResource[],
	person: unknown,
	holds: (right: Right) => boolean
) =>
	resources
		.filter((resource) => resource.inSearch && mayRead(resource, 'list', holds))
		.map((resource) => seenBy(resource, person))
		.filter(({ search }) => search.length > 0);

const titleOf = (
	{ title, schema }: AnyResource,
	{ record, labels, withheld = [] }: Row<AnyResource>
) => {
	if (withheld.includes(title as 'id')) return null;
	const value = (record as Readonly<Record<string, unknown>>)[title];
	const languages = textsOf(schema.fields[title]);
	const text = languages.length > 0 ? labelIn(languages, value) : String(value ?? '');
	return ((labels as Readonly<Record<string, string | undefined>>)[title] ?? text) || null;
};

export const beginsWith = (title: string | null, term: string) =>
	title?.toLowerCase().startsWith(term.toLowerCase()) === true;

export const findIn = Effect.fnUntraced(function* (resource: AnyResource) {
	const { resourceName, sorts } = resource;
	const source = yield* sourceServiceOf<AnyResource>(resource);
	const { whileSignedIn } = yield* Caller;
	const none: SearchAnswer = { groups: [], unanswered: [] };
	return ({ term, only }: { readonly term: string; readonly only: string | null }) => {
		const filtered = { search: term, filters: {} };
		const sort = { by: (sorts[0] ?? 'id') as 'id', descending: false };
		const asked = Effect.all(
			[source.list({ ...filtered, sort, take: READ }, null), source.total(filtered)],
			{ concurrency: 2 }
		);
		return whileSignedIn(asked).pipe(
			Effect.timeout(only === null ? '1 second' : '5 seconds'),
			Effect.map(([{ entries }, count]): SearchAnswer => {
				const hits = entries.map((row) => ({ id: row.record.id, title: titleOf(resource, row) }));
				const [first, others] = [true, false].map((begins) =>
					hits.filter(({ title }) => beginsWith(title, term) === begins)
				) as [typeof hits, typeof hits];
				const shown = [...first, ...others].slice(0, MOST_HITS);
				return count === 0
					? none
					: { groups: [{ resource: resourceName, count, hits: shown }], unanswered: [] };
			}),
			Effect.catch((failure) =>
				Effect.succeed<SearchAnswer>(
					isFinal(failure) ? none : { groups: [], unanswered: [resourceName] }
				)
			)
		);
	};
});
