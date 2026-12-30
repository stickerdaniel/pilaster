import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Mount, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, ClippedText, cn, Icon, ImageIcon } from '#repo/components/internal';
import { StoredFile } from '#repo/core/internal';
import { searchFallback } from '../pages/fallbacks.ts';
import { KEPT_FOR, smallCopiesOf } from './small-copies.ts';
import type { Whole } from './source-files.ts';
import { WatchPicture } from './watch-picture.ts';
import { WatchReturn } from './watch-return.ts';

const SIZES = { cell: 'size-8', part: 'size-14', page: 'size-24 md:size-30' };

const Message = UiSchema.TaggedEnum({
	Found: { address: Schema.NullOr(Schema.String), at: Schema.Finite },
	Drew: { width: Schema.Finite, height: Schema.Finite, at: Schema.Finite },
	Returned: {},
	Opened: {},
	Missed: {},
	Closed: {},
	Settled: {}
});

const Miss = Mount.make('Miss', {}, () => Effect.void);

const isDrawable = (address: string) =>
	Effect.promise(() => {
		const picture = new Image();
		picture.src = address;
		return picture.decode().then(
			() => true,
			() => false
		);
	});

export const pictureOf = (kit: Whole) => {
	const smallCopy = smallCopiesOf(kit);
	const View = Component.lazy('PictureView', () =>
		import('./picture-view.ts').then(({ pictureViewOf }) => pictureViewOf(kit))
	);
	return Html.component({
		name: 'Picture',
		props: Schema.Struct({
			record: Schema.String,
			file: StoredFile,
			look: Schema.Literals(['cell', 'part', 'page'])
		}),
		model: Schema.Struct({
			address: Schema.String,
			foundAt: Schema.Finite,
			state: Schema.Literals(['Asks', 'Draws', 'Lost', 'Gone']),
			tries: Schema.Int,
			view: Schema.Literals(['None', 'Open', 'Missed', 'Closing'])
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
			const { record, file, look } = h.props;
			const { key, name } = file;
			const isLost = state === 'Lost' || state === 'Gone';
			const tile = Button(h, {
				variant: 'ghost',
				size: 'icon',
				class: cn('rounded-sm bg-muted text-muted-foreground', SIZES[look]),
				props: { type: 'button' },
				onPress: Message.Opened()
			})
				.key('tile')
				.attr('aria-label', `Open ${name}`)
				.children(
					state === 'Draws'
						? h.img
								.key(address)
								.class('size-full rounded-[inherit] object-cover')
								.attrs({ loading: 'lazy', decoding: 'async', alt: '', src: address })
								.onMount(WatchPicture().pipe(Mount.map(Message.Drew)))
						: isLost &&
								h.span
									.key(state)
									.onMount(
										state === 'Lost' && WatchReturn().pipe(Mount.map(() => Message.Returned()))
									)
									.children(Icon(h, ImageIcon, 'size-4')),
					h.span.class('absolute inset-0 rounded-[inherit] border')
				);
			return h.div.class('flex min-w-0 items-center gap-2').children(
				tile,
				isLost && look === 'cell' && ClippedText(h, name),
				view === 'Missed' && searchFallback(h, name, 'The picture'),
				(view === 'Open' || view === 'Closing') &&
					View(h, {
						key,
						props: { record, file, open: view === 'Open' },
						onEmit: { Closed: () => Message.Closed(), Settled: () => Message.Settled() },
						fallback: ({ _tag }) => {
							const nothing = h.span.class('hidden');
							return _tag === 'Failure'
								? nothing.onMount(Miss().pipe(Mount.map(() => Message.Missed())))
								: nothing;
						}
					})
			);
		}
	});
};
export type Picture = ReturnType<typeof pictureOf>;
