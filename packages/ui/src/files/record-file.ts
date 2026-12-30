import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	cn,
	DownloadIcon,
	FileName,
	FileTextIcon,
	Icon,
	ImageIcon,
	sizeText
} from '#repo/components/internal';
import { StoredFile } from '#repo/core/internal';
import type { Kit } from '../pages/kit.ts';
import { openFile, saveFile } from './open-file.ts';
import { pictureOf } from './picture.ts';

const Message = UiSchema.TaggedEnum({
	Opened: {},
	Answered: { failure: Schema.String }
});

const TILE =
	'relative grid size-10 shrink-0 place-content-center rounded-sm bg-muted text-muted-foreground after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-border';

export const recordFileOf = (kit: Kit) => {
	const Picture = pictureOf(kit);
	return Html.component({
		name: 'RecordFile',
		props: Schema.Struct({
			record: Schema.String,
			file: StoredFile,
			small: Schema.Boolean,
			picture: Schema.Boolean
		}),
		model: Schema.Struct({ opens: Schema.Int, failure: Schema.String }),
		message: Message,
		restore: false
	}).make({
		init: () => ({ opens: 0, failure: '' }),
		update: {
			Opened: ($) => $.set({ opens: $.model.opens + 1, failure: '' }),
			Answered: ($, { failure }) => $.set({ opens: 0, failure })
		},
		subscriptions: ({ props: { record, file, picture }, model: { opens } }) => [
			opens > 0 &&
				Subscription.make('open', opens, () =>
					Stream.map(
						Stream.fromEffect((picture ? saveFile : openFile)(kit, record, file)),
						(failure) => Message.Answered({ failure })
					)
				)
		],
		view: (h, { failure }) => {
			const { record, file, small, picture } = h.props;
			const { name, type, size } = file;
			return h.div.class('flex min-w-0 flex-col gap-1').children(
				h.div.class(cn('flex min-w-0 gap-3', (small || !picture) && 'items-center')).children(
					picture &&
						Picture(h, { key: file.key, props: { record, file, look: small ? 'part' : 'page' } }),
					!small &&
						!picture &&
						h.span
							.class(TILE)
							.attr('aria-hidden', 'true')
							.children(Icon(h, type.startsWith('image/') ? ImageIcon : FileTextIcon, 'size-4')),
					h.div
						.class(cn('flex-1', small ? 'min-w-20' : 'min-w-0'))
						.children(
							h.p.class('text-pretty wrap-anywhere').children(FileName(h, name)),
							h.p.class('text-xs text-muted-foreground').children(sizeText(size))
						),
					(small || !picture) &&
						Button(h, {
							variant: 'ghost',
							size: 'icon-sm',
							class: 'max-md:size-10',
							onPress: Message.Opened()
						})
							.attr('aria-label', `Download ${name}`)
							.children(Icon(h, DownloadIcon))
				),
				failure !== '' &&
					h.p.class('text-sm text-destructive-text').attr('role', 'alert').children(failure)
			);
		}
	});
};
export type RecordFile = ReturnType<typeof recordFileOf>;
