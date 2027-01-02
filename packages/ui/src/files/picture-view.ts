import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Mount, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	Dialog,
	SurfaceContent,
	DownloadIcon,
	Icon,
	ImageIcon,
	sizeText,
	XIcon
} from '#repo/components/internal';
import { StoredFile } from '#repo/core/internal';
import { findFile, saveFile } from './open-file.ts';
import type { Whole } from './source-files.ts';
import { WatchPicture } from './watch-picture.ts';

const Message = UiSchema.TaggedEnum({
	Found: { address: Schema.String, failure: Schema.String },
	Drew: { width: Schema.Finite, height: Schema.Finite, at: Schema.Finite },
	Saved: {},
	Answered: { failure: Schema.String },
	RequestedClose: {},
	SettledClosed: {}
});

const Events = UiSchema.TaggedEnum({ Closed: {}, Settled: {} });

const UNSHOWN = 'The picture could not be shown.';
const WHOLE =
	'max-md:h-dvh max-md:max-h-none max-md:max-w-none! max-md:rounded-none md:h-[90dvh] md:max-w-[78vw]';

export const pictureViewOf = (kit: Whole) =>
	Html.component({
		name: 'PictureView',
		props: Schema.Struct({ record: Schema.String, file: StoredFile, open: Schema.Boolean }),
		model: Schema.Struct({
			address: Schema.String,
			failure: Schema.String,
			width: Schema.Finite,
			height: Schema.Finite,
			saves: Schema.Int
		}),
		message: Message,
		events: Events,
		restore: false
	}).make({
		init: () => ({ address: '', failure: '', width: 0, height: 0, saves: 0 }),
		update: {
			Found: ($, { address, failure }) =>
				$.evolve({ address: () => address, failure: () => failure }),
			Drew: ($, { width, height }) =>
				$.evolve({
					width: () => width,
					height: () => height,
					failure: (failure) => (width > 0 ? failure : UNSHOWN)
				}),
			Saved: ($) => $.evolve({ saves: (saves) => saves + 1, failure: () => '' }),
			Answered: ($, { failure }) => $.evolve({ saves: () => 0, failure: () => failure }),
			RequestedClose: ($) => $.emit(Events.Closed()),
			SettledClosed: ($) => $.emit(Events.Settled())
		},
		subscriptions: ({ props: { record, file }, model: { address, failure, saves } }) => [
			address === '' &&
				failure === '' &&
				Subscription.make('find', file.key, () =>
					Stream.map(Stream.fromEffect(findFile(kit, record, file)), Message.Found)
				),
			saves > 0 &&
				Subscription.make('save', saves, () =>
					Stream.map(Stream.fromEffect(saveFile(kit, record, file)), (failure) =>
						Message.Answered({ failure })
					)
				)
		],
		view: (h, { address, failure, width, height }) => {
			const { file, open } = h.props;
			const { name, size } = file;
			const about = [width > 0 && `${width} x ${height}`, sizeText(size)].filter(Boolean);
			const isShown = address !== '' && failure !== UNSHOWN;
			const save = (className: string) =>
				Button(h, {
					variant: 'outline',
					size: 'default',
					class: className,
					props: { type: 'button' },
					onPress: Message.Saved()
				}).children(Icon(h, DownloadIcon), 'Download original');
			return Dialog(h, {
				props: { open },
				onEmit: {
					RequestedOpen: () => undefined,
					RequestedClose: () => Message.RequestedClose(),
					Settled: ({ open }) => (open ? undefined : Message.SettledClosed())
				},
				view: (dialog) =>
					SurfaceContent(h, dialog, { shape: 'dialog', class: WHOLE }).children(
						h.div.class('flex shrink-0 items-center gap-2 border-b py-2.5 pr-3 pl-4').children(
							h.div
								.class('min-w-0 flex-1')
								.children(
									dialog
										.title(h.h2.class('truncate font-medium').attr('title', name))
										.children(name),
									h.p.class('text-xs text-muted-foreground tabular-nums').children(about.join(', '))
								),
							save('max-md:hidden'),
							Button(h, {
								variant: 'ghost',
								size: 'icon',
								element: dialog.initialFocus(dialog.close(h.button))
							})
								.attr('aria-label', 'Close')
								.children(Icon(h, XIcon))
						),
						h.div
							.class('flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted')
							.children(
								isShown
									? h.img
											.key(address)
											.class('size-full object-contain')
											.attrs({ alt: name, src: address })
											.onMount(WatchPicture().pipe(Mount.map(Message.Drew)))
									: failure !== '' && Icon(h, ImageIcon, 'size-6 text-muted-foreground')
							),
						failure !== '' &&
							h.p
								.class('shrink-0 border-t px-4 py-3 text-destructive-text')
								.attr('role', 'alert')
								.children(failure),
						h.div.class('shrink-0 border-t p-4 md:hidden').children(save('h-10 w-full'))
					)
			});
		}
	});
