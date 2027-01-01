import * as Effect from 'effect/Effect';
import {
	Behind,
	folded,
	hitOf,
	labelIn,
	sourceServiceOf,
	startOrder,
	textsOf,
	type AnyResource,
	type Hit,
	type Row,
	type SearchAnswer
} from '#repo/core/internal';
import { Caller } from '../session/sessions.ts';
import { isFinal } from './resource-queries.ts';

const [MOST_HITS, READ] = [3, 5] as const;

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
	title !== null && folded(title).startsWith(folded(term));

const rankOf = ({ title, record, labels }: Hit, term: string) => {
	if (beginsWith(title, term)) return 0;
	const texts = [title, ...Object.values(labels), ...Object.values(record)];
	return texts.some((text) => typeof text === 'string' && folded(text).includes(folded(term)))
		? 1
		: 2;
};

export const findIn = Effect.fnUntraced(function* (resource: AnyResource) {
	const { resourceName } = resource;
	const sort = startOrder(resource) as { readonly by: 'id'; readonly descending: boolean };
	const source = yield* sourceServiceOf<AnyResource>(resource);
	const { whileSignedIn } = yield* Caller;
	const none: SearchAnswer = { groups: [], unanswered: [] };
	return ({ term, only }: { readonly term: string; readonly only: string | null }) => {
		const filtered = { search: term, filters: {} };
		const asked = Effect.all(
			[source.list({ ...filtered, sort, take: READ }, null), source.total(filtered)],
			{ concurrency: 2 }
		);
		return whileSignedIn(asked).pipe(
			Effect.provideService(Behind, () => {}),
			Effect.timeout(only === null ? '1 second' : '5 seconds'),
			Effect.map(([{ entries }, count]): SearchAnswer => {
				const hits = entries.map((row) => hitOf(resource, titleOf(resource, row), row));
				const shown = hits
					.map((hit) => ({ hit, rank: rankOf(hit, term) }))
					.sort((a, b) => a.rank - b.rank)
					.map(({ hit }) => hit)
					.slice(0, MOST_HITS);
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
