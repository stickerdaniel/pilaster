import * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { eventsOf, storeOf } from './desk.ts';
import type { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { DAY, firstKeyAt, isFor, isKey, SHOWN_DAYS, type Audience } from './notice-keys.ts';
import { StrictCommand } from './strict.ts';

const MOST_KEPT = 2000;
const MOST_KEYS = 1000;

const As = Schema.Literals(['read', 'removed']);
const Keys = Schema.Array(
	Schema.String.check(Schema.makeFilter((key) => isKey(key) || 'This is no key of a notice'))
).check(
	Schema.makeFilter(
		({ length }) =>
			length <= MOST_KEYS ||
			`One command marks at most ${MOST_KEYS.toLocaleString('en')} notices, not ${length.toLocaleString('en')}`
	)
);
const Marking = Schema.Struct({ as: As, keys: Schema.Array(Schema.String) });
type Marking = typeof Marking.Type;

const Marks = Schema.Struct({
	after: Schema.String,
	read: Schema.Array(Schema.String),
	removed: Schema.Array(Schema.String)
});
export type Marks = typeof Marks.Type;
const NoticeMarks = Schema.Struct({ person: Marks, right: Marks });
export type NoticeMarks = typeof NoticeMarks.Type;

const NONE: Marks = { after: '', read: [], removed: [] };

export const afterOf = (audience: Audience, { after }: Marks, now: number) => {
	const oldest = firstKeyAt(audience, now - SHOWN_DAYS * DAY + 1);
	return after > oldest ? after : oldest;
};

const isNews = ({ after, read, removed }: Marks, { as, keys }: Marking) => {
	const known = new Set(as === 'read' ? [...read, ...removed] : removed);
	return keys.filter((key) => key > after && !known.has(key));
};

const markedBy = (audience: Audience, held: Marks, { as, keys }: Marking, now: number): Marks => {
	const marked = keys.filter(isFor(audience));
	const removed = new Set([...held.removed, ...(as === 'removed' ? marked : [])]);
	const all = [...new Set([...held.read, ...held.removed, ...marked])].toSorted();
	const oldest = afterOf(audience, held, now);
	const dropped = all.at(-MOST_KEPT - 1) ?? '';
	const after = dropped > oldest ? dropped : oldest;
	const kept = all.filter((key) => key > after);
	return {
		after,
		read: kept.filter((key) => !removed.has(key)),
		removed: kept.filter((key) => removed.has(key))
	};
};

export const marksOf = <Session extends Right, Person extends Actor>({
	session,
	person: asker
}: Setup<Session, Person>) => {
	const asking = asker as Context.Key<never, Person>;
	const events = eventsOf('NoticeMarks', { state: NoticeMarks, changes: Schema.Array(Marking) });
	const OfAnother = Domain.Rejection('PilasterNoticeMarksOfAnother');
	const Mark = Object.assign(
		StrictCommand(
			'PilasterMarkNotices',
			{
				middleware: [session] as readonly [Session],
				input: { id: Schema.String, as: As, keys: Keys },
				events: [events.Arranged],
				rejects: [OfAnother]
			},
			{
				description: FOR_TOOLS
					? 'Mark your notices as read, or remove them for yourself, by the keys that PilasterPulse gives. The id is your own id as a person.'
					: ''
			}
		),
		{ servesPanel: true as const }
	);
	const { Store, Keep } = storeOf(
		'NoticeMarks',
		events,
		{
			state: NoticeMarks,
			initial: { person: NONE, right: NONE },
			applied: ({ person, right }, marking, { at: { epochMilliseconds: now } }) => ({
				person: markedBy('person', person, marking, now),
				right: markedBy('right', right, marking, now)
			})
		},
		{
			commands: [Mark],
			keyOf: ({ id }: { readonly id: string }) => id,
			decide: {
				PilasterMarkNotices: Effect.fn(function* (
					held: NoticeMarks,
					{ id, as, keys }: Marking & { readonly id: string }
				) {
					if ((yield* asking).id !== id) return yield* new OfAnother();
					const fresh = (['person', 'right'] as const).flatMap((audience) =>
						isNews(held[audience], { as, keys: keys.filter(isFor(audience)) })
					);
					if (fresh.length === 0) return [];
					return [new events.Arranged({ id, changes: [{ as, keys: fresh }] })];
				})
			}
		}
	);
	return {
		Store,
		Keep,
		Forget: Domain.Rewrite('PilasterForgetNoticeMarks', { of: Store, delete: true })
	};
};

type Parts<Session extends Right> = ReturnType<typeof marksOf<Session, Actor>>;
type Part<Session extends Right, P extends keyof Parts<Session>> = Parts<Session>[P];
export interface MarksStore<Session extends Right> extends Part<Session, 'Store'> {
	readonly aggregateName: 'PilasterNoticeMarks';
}
export interface MarksKeep<Session extends Right> extends Part<Session, 'Keep'> {
	readonly compactionName: 'PilasterKeepNoticeMarks';
}
export interface MarksForget<Session extends Right> extends Part<Session, 'Forget'> {
	readonly rewriteName: 'PilasterForgetNoticeMarks';
}

export type MarksOfPerson = ReturnType<typeof marksOf<Right, Actor>>;
