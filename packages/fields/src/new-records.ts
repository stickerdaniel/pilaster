import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';
import { withArticle } from '#repo/core/internal';
import { Choice, Follows } from './choices.ts';

const Place = { form: Schema.String, at: Schema.String };

export const Wanted = Schema.Struct({
	...Place,
	resource: Schema.String,
	field: Schema.String,
	follows: Follows,
	draft: Schema.String,
	to: Schema.String,
	text: Schema.String
});
export type Wanted = typeof Wanted.Type;

const Offer = Schema.Struct({ one: Schema.String, may: Schema.Boolean });

export const NewRecords = Schema.Struct({
	offers: Schema.Record(Schema.String, Offer),
	turns: Schema.Int,
	open: Schema.Array(Schema.Struct({ ...Wanted.fields, turn: Schema.Int })),
	chosen: Schema.NullOr(Schema.Struct({ ...Place, choice: Choice })),
	notes: Schema.Array(
		Schema.Struct({ ...Place, held: Schema.String, hidden: Schema.NullOr(Schema.String) })
	)
});
export type NewRecords = typeof NewRecords.Type;

export const NewRecordsMessage = UiSchema.TaggedEnum({
	Asked: { wanted: Wanted },
	Took: {},
	Chose: { turn: Schema.Int, choice: Choice, created: Schema.Boolean },
	StayedHidden: { turn: Schema.Int },
	Left: { turn: Schema.Int },
	Moved: {}
});
export type NewRecordsMessage = typeof NewRecordsMessage.Type;

export const RECEIVES = ['Asked', 'Took', 'Chose', 'StayedHidden', 'Left'] as const;

export const NewRecordsKept = Component.sharedKey({
	name: 'NewRecords',
	schema: NewRecords,
	message: NewRecordsMessage,
	receives: RECEIVES
});

const MOST_LAYERS = 3;

export const offerIn = (news: NewRecords | undefined, to: string | undefined) =>
	news && to !== undefined && news.open.length < MOST_LAYERS - 1 ? news.offers[to] : undefined;

export const addingIn = (offer: ReturnType<typeof offerIn>, ready: boolean) => ({
	adds: offer?.may ? { label: `New ${offer.one}`, ready } : undefined,
	hint:
		offer && !offer.may && ready
			? `You can choose ${withArticle(offer.one)}, but not create one.`
			: undefined
});

export const isAt = (
	place: { readonly form: string; readonly at: string },
	{ form, at }: { readonly form: string; readonly at: string }
) => place.form === form && place.at === at;

export const noteOn = (
	news: NewRecords | undefined,
	place: { readonly form: string; readonly at: string },
	draft: string,
	what: string
) => {
	const note = news?.notes.find((each) => isAt(each, place));
	if (!note || (draft !== note.held && !draft.includes(JSON.stringify(note.held))))
		return undefined;
	return note.hidden === null
		? `Created. It stays, even if you cancel this ${what}.`
		: `The ${note.hidden} exists, and you cannot choose it here.`;
};
