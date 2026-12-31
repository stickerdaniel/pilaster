import type { Waitable } from '@alchemy.run/domain/Query';
import * as Schema from 'effect/Schema';
import { LinkPage, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { referencesOf } from './origin.ts';
import { CursorRefused } from './refusals.ts';
import type { Searched } from './search.ts';
import { StrictQuery } from './strict.ts';

const waitsOf = (links: readonly Searched[]): readonly Waitable[] => [
	...new Set(
		links.flatMap(({ listed }) => [
			...(listed.past ? [listed.past.rows] : []),
			...referencesOf(listed).flatMap(({ target }) => target.waits)
		])
	)
];

export const linkedPastOf =
	<Session extends Right, Person extends Actor>({ session }: Setup<Session, Person>) =>
	(links: readonly Searched[]) =>
		StrictQuery(
			'PilasterLinkPast',
			{
				middleware: [session] as readonly [Session],
				input: {
					resource: Schema.String,
					id: Schema.String,
					after: Schema.NullOr(Schema.String)
				},
				success: LinkPage,
				rejects: [CursorRefused] as const,
				get waitsFor() {
					return waitsOf(links);
				}
			},
			{
				description: FOR_TOOLS
					? 'What happened to the links of one record, the newest first. resource is the name of the resource that shows the record. Pass next as after.'
					: ''
			}
		);

type Query<Session extends Right> = ReturnType<ReturnType<typeof linkedPastOf<Session, Actor>>>;
export interface LinkedPast<Session extends Right> extends Query<Session> {
	readonly queryName: 'PilasterLinkPast';
}
