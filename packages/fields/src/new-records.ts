import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';
import { NEW } from '#repo/components/internal';
import type { Choice, Follows } from './choices.ts';

export interface Layer {
	readonly form: string;
	readonly at: string;
	readonly resource: string;
	readonly field: string;
	readonly follows: typeof Follows.Type;
	readonly draft: string;
	readonly to: string;
	readonly text: string;
	readonly left?: boolean;
	readonly choice?: Choice;
	readonly note?: { readonly held: string; readonly text: string };
}

export interface NewRecords {
	readonly offers: {
		readonly [resource in string]?: { readonly adds?: string; readonly empty?: string };
	};
	readonly layers: readonly Layer[];
}

const kept = <A>() => Schema.Unknown as unknown as Schema.Codec<A, unknown>;

export const Layer = kept<Layer>();
export const NewRecords = kept<NewRecords>();

export const NewRecordsMessage = UiSchema.TaggedEnum({
	Changed: { turn: Schema.Int, now: kept<Partial<Layer>>() },
	Moved: {}
});
export type NewRecordsMessage = typeof NewRecordsMessage.Type;

export const RECEIVES = ['Changed'] as const;

export const NewRecordsKept = Component.sharedKey({
	name: 'NewRecords',
	schema: NewRecords,
	message: NewRecordsMessage,
	receives: RECEIVES
});

type News = NewRecords | undefined;

const MOST_LAYERS = 3;

export const isOpen = ({ left }: Layer) => !left;

export const offerIn = (news: News, to = '') =>
	news && news.layers.filter(isOpen).length < MOST_LAYERS - 1 ? news.offers[to] : undefined;

export const newRow = (adds: string | undefined, term: string, isSettled: boolean) =>
	adds ? [{ value: NEW, label: term ? `${adds} “${term}”` : adds, disabled: !isSettled }] : [];

export const asked = (news: News, now: Layer) =>
	NewRecordsMessage.Changed({ turn: news?.layers.length ?? 0, now });

export const lastAt = <K extends 'choice' | 'note'>(
	news: News,
	form: string,
	at: string,
	key: K
): Layer[K] =>
	news?.layers.findLast((each) => each.form === form && each.at === at && each[key])?.[key];
