import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Mount, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, ClippedText, cn, Icon, ImageIcon, tileIn } from '#repo/components/internal';
import { StoredFile } from '#repo/core/internal';
import { searchFallback } from '../pages/fallbacks.ts';
import { KEPT_FOR, smallCopiesOf } from './small-copies.ts';
import type { Whole } from './source-files.ts';
import { WatchPicture } from './watch-picture.ts';
import { WatchReturn } from './watch-return.ts';

const SIZES = { cell: 'size-8', part: 'size-14', page: 'size-24 md:size-30' };

export const TileShape = Schema.Struct({ width: Schema.Finite, height: Schema.Finite });

const Message = UiSchema.TaggedEnum({
	Found: { address: Schema.NullOr(Schema.String), at: Schema.Finite },
	Drew: { width: Schema.Finite, height: Schema.Finite, at: Schema.Finite },
	Returned: {},
	Opened: {},
	Missed: {},
	Closed: {},
	Settled: {}
});

export const Miss = Mount.make('Miss', {}, () => Effect.void);

const isDrawable = (address: string) =>
	Effect.promise(() => {
		const picture = new Image();
		picture.src = address;
		return picture.decode().then(
			() => true,
			() => false
		);
	});

export const FullView = Schema.Literals(['None', 'Open', 'Missed', 'Closing']);

export const fullViewOf = (kit: Whole) => {
	const View = Component.lazy('PictureView', () =>
		import('./picture-view.ts').then(({ pictureViewOf }) => pictureViewOf(kit))
	);
	return <Msg>(
		h: Html.H<Msg>,
		view: typeof FullView.Type,
		{ record, file }: { readonly record: string; readonly file: StoredFile },
		told: Readonly<Record<'closed' | 'settled' | 'missed', Msg>>
	) =>
		view === 'Missed'
			? searchFallback(h, file.name, 'The picture')
			: view !== 'None' &&
				View(h, {
					key: file.key,
					props: { record, file, open: view === 'Open' },
					onEmit: { Closed: () => told.closed, Settled: () => told.settled },
					fallback: ({ _tag }) => {
						const nothing = h.span.class('hidden');
						return _tag === 'Failure'
							? nothing.onMount(Miss().pipe(Mount.map(() => told.missed)))
							: nothing;
					}
				});
};

export const pictureOf = (kit: Whole) => {
	const smallCopy = smallCopiesOf(kit);
	const fullView = fullViewOf(kit);
	return Html.component({
		name: 'Picture',
		props: Schema.Struct({
			record: Schema.String,
			file: StoredFile,
			look: Schema.Literals(['cell', 'part', 'page']),
			shape: Schema.optionalKey(TileShape)
		}),
		model: Schema.Struct({
			address: Schema.String,
			foundAt: Schema.Finite,
			state: Schema.Literals(['Asks', 'Draws', 'Lost', 'Gone']),
			tries: Schema.Int,
			view: FullView
		}),
		message: Message,
		restore: false
	}).make({
		init: () => ({ address: '', foundAt: 0, state: 'Asks', tries: 0, view: 'None' }),
		update: {
			Found: ($, { address, at }) =>
				$.evolve({
					address: () => address ?? '',
					foundAt: () => at,
					tries: () => 0,
					state: () => (address === null ? 'Gone' : 'Draws')
				}),
			Drew: ($, { width, at }) => {
				if (width > 0) return $.evolve({});
				const isOld = at - $.model.foundAt > KEPT_FOR;
				return $.evolve({ state: () => (isOld ? 'Asks' : 'Lost') });
			},
			Returned: ($) => $.evolve({ tries: (tries) => tries + 1 }),
			Opened: ($) => $.evolve({ view: () => 'Open' }),
			Missed: ($) => $.evolve({ view: () => 'Missed' }),
			Closed: ($) => $.evolve({ view: () => 'Closing' }),
			Settled: ($) => $.evolve({ view: () => 'None' })
		},
		subscriptions: ({ props: { record, file }, model: { address, state, tries } }) => {
			const find = smallCopy(record, file.key, address);
			return [
				state === 'Asks' &&
					Subscription.make('small', file.key, () =>
						Stream.map(Stream.fromEffect(find), Message.Found)
					),
				state === 'Lost' &&
					tries > 0 &&
					Subscription.make('again', tries, () =>
						Stream.fromEffect(find).pipe(
							Stream.filterEffect(({ address }) =>
								address === null ? Effect.succeed(true) : isDrawable(address)
							),
							Stream.map(Message.Found)
						)
					)
			];
		},
		view: (h, { address, state, view }) => {
			const { record, file, look, shape } = h.props;
			const { name } = file;
			const isLost = state === 'Lost' || state === 'Gone';
			const mark = h.span.key(state).children(Icon(h, ImageIcon, 'size-4'));
			const tile = Button(h, {
				variant: 'ghost',
				size: 'icon',
				class: cn(
					'relative rounded-sm bg-muted text-muted-foreground',
					shape ? 'h-auto' : SIZES[look]
				),
				props: { type: 'button' },
				onPress: Message.Opened()
			})
				.key('tile')
				.style(shape ? tileIn(shape) : {})
				.attr('aria-label', `Open ${name}`)
				.children(
					state === 'Draws'
						? h.img
								.key(address)
								.class('size-full rounded-[inherit] object-cover')
								.attrs({ loading: 'lazy', decoding: 'async', alt: '', src: address })
								.onMount(WatchPicture().pipe(Mount.map(Message.Drew)))
						: isLost &&
								(state === 'Lost'
									? mark.onMount(WatchReturn().pipe(Mount.map(() => Message.Returned())))
									: mark),
					h.span.class('absolute inset-0 rounded-[inherit] border')
				);
			return h.div
				.class('flex min-w-0 items-center gap-2')
				.children(
					tile,
					isLost && look === 'cell' && ClippedText(h, name),
					fullView(
						h,
						view,
						{ record, file },
						{ closed: Message.Closed(), settled: Message.Settled(), missed: Message.Missed() }
					)
				);
		}
	});
};
export type Picture = ReturnType<typeof pictureOf>;
