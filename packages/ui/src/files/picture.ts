import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Mount, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, ClippedText, cn, Icon, ImageIcon } from '#repo/components/internal';
import { StoredFile } from '#repo/core/internal';
import { smallCopiesOf } from './small-copies.ts';
import type { Whole } from './source-files.ts';
import { WatchPicture } from './watch-picture.ts';

const ADDRESS_ENDS = 14 * 60_000;

const SIZES = { cell: 'size-8', part: 'size-14', page: 'size-24 md:size-30' };

const Message = UiSchema.TaggedEnum({
	Found: { address: Schema.NullOr(Schema.String), at: Schema.Finite },
	Drew: { width: Schema.Finite, height: Schema.Finite, at: Schema.Finite },
	Opened: {},
	Closed: {},
	Settled: {}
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
			state: Schema.Literals(['Asks', 'Draws', 'Gone']),
			view: Schema.Literals(['None', 'Open', 'Closing'])
		}),
		message: Message,
		restore: false
	}).make({
		init: () => ({ address: '', foundAt: 0, state: 'Asks', view: 'None' }),
		update: {
			Found: ($, { address, at }) =>
				$.evolve({
					address: () => address ?? '',
					foundAt: () => at,
					state: () => (address === null ? 'Gone' : 'Draws')
				}),
			Drew: ($, { width, at }) => {
				if (width > 0) return $.evolve({});
				const isOld = at - $.model.foundAt > ADDRESS_ENDS;
				return $.evolve({ state: () => (isOld ? 'Asks' : 'Gone') });
			},
			Opened: ($) => $.evolve({ view: () => 'Open' }),
			Closed: ($) => $.evolve({ view: () => 'Closing' }),
			Settled: ($) => $.evolve({ view: () => 'None' })
		},
		subscriptions: ({ props: { record, file }, model: { state } }) => [
			state === 'Asks' &&
				Subscription.make('small', file.key, () =>
					Stream.fromEffect(
						smallCopy(record, file.key).pipe(
							Effect.orElseSucceed(() => null),
							Effect.map((address) => Message.Found({ address, at: performance.now() }))
						)
					)
				)
		],
		view: (h, { address, state, view }) => {
			const { record, file, look } = h.props;
			const { key, name } = file;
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
						: state === 'Gone' && Icon(h, ImageIcon, 'size-4'),
					h.span.class('absolute inset-0 rounded-[inherit] border')
				);
			return h.div.class('flex min-w-0 items-center gap-2').children(
				tile,
				state === 'Gone' && look === 'cell' && ClippedText(h, name),
				view !== 'None' &&
					View(h, {
						key,
						props: { record, file, open: view === 'Open' },
						onEmit: { Closed: () => Message.Closed(), Settled: () => Message.Settled() },
						fallback: () => h.span.class('hidden')
					})
			);
		}
	});
};
export type Picture = ReturnType<typeof pictureOf>;
