import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';
import { withArticle } from '#repo/core/internal';
import type { Choice, Follows } from './choices.ts';

export interface Place {
	readonly form: string;
	readonly at: string;
}

export interface Wanted extends Place {
	readonly resource: string;
	readonly field: string;
	readonly follows: typeof Follows.Type;
	readonly draft: string;
	readonly to: string;
	readonly text: string;
}

export interface NewRecords {
	readonly offers: {
		readonly [resource in string]?: { readonly one: string; readonly may: boolean };
	};
	readonly turns: number;
	readonly open: ReadonlyArray<Wanted & { readonly turn: number }>;
	readonly chosen: (Place & { readonly choice: Choice }) | null;
	readonly notes: ReadonlyArray<Place & { readonly held: string; readonly text: string | null }>;
}

const kept = <A>() => Schema.Unknown as unknown as Schema.Codec<A, unknown>;

export const Wanted = kept<Wanted>();
export const NewRecords = kept<NewRecords>();

export const NewRecordsMessage = UiSchema.TaggedEnum({
	Asked: { wanted: Wanted },
	Answered: {
		chosen: kept<NewRecords['chosen']>(),
		note: kept<NewRecords['notes'][number] | null>()
	},
	Left: { turn: Schema.Int },
	Moved: {}
});
export type NewRecordsMessage = typeof NewRecordsMessage.Type;

export const RECEIVES = ['Asked', 'Answered', 'Left'] as const;

export const NewRecordsKept = Component.sharedKey({
	name: 'NewRecords',
	schema: NewRecords,
	message: NewRecordsMessage,
	receives: RECEIVES
});

const MOST_LAYERS = 3;

export const addingIn = (
	news: NewRecords | undefined,
	to: string | undefined,
	isSettled: boolean
) => {
	const offer = news && news.open.length < MOST_LAYERS - 1 ? news.offers[to ?? ''] : undefined;
	if (!offer) return undefined;
	return offer.may
		? { adds: `New ${offer.one}`, waits: !isSettled }
		: isSettled
			? { hint: `You can choose ${withArticle(offer.one)}, but not create one.` }
			: undefined;
};

export const newlyChosen = (
	news: NewRecords | undefined,
	form: string,
	at: string,
	taken: ReadonlyArray<{ readonly choice: Choice }>
) => {
	const chosen = news?.chosen;
	const isNew = chosen?.form === form && chosen.at === at;
	return isNew && !taken.some(({ choice }) => choice === chosen.choice) ? chosen.choice : undefined;
};
