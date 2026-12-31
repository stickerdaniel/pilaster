import * as Schema from 'effect/Schema';
import { SearchAnswer, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import type { ManyAction } from './run.ts';
import { StrictQuery } from './strict.ts';

export type Searched = Pick<ManyAction, 'listed' | 'log'>;

export const searchOf = <Session extends Right, Person extends Actor>({
	session
}: Setup<Session, Person>) =>
	StrictQuery(
		'PilasterSearch',
		{
			middleware: [session] as readonly [Session],
			input: { term: Schema.String, only: Schema.NullOr(Schema.String) },
			success: SearchAnswer
		},
		{
			description: FOR_TOOLS
				? 'Up to three records of each resource that match a text of two letters or more, and the number of all that match. Send null as only for every resource. Send a name from unanswered as only to ask this one again.'
				: ''
		}
	);

type Query<Session extends Right> = ReturnType<typeof searchOf<Session, Actor>>;
export interface SearchQuery<Session extends Right> extends Query<Session> {
	readonly queryName: 'PilasterSearch';
}
