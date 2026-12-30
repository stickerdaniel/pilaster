import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { failedToast, ToastProvider } from '#repo/components/internal';
import { Download } from '#repo/core/internal';

const Open = Command.make('OpenDownload', { args: { file: Download } }, ({ file }) =>
	Effect.tryPromise(() => import('./frame.ts')).pipe(
		Effect.flatMap(({ openDownload }) => openDownload(file)),
		Effect.catch(() => Effect.succeed(file.name)),
		Effect.map((unopened) => ({ unopened }))
	)
);

export const DownloadsMessage = UiSchema.TaggedEnum({
	Given: { file: Download },
	Answered: { unopened: Schema.String }
});

export const Downloads = Component.define({
	name: 'Downloads',
	model: Schema.Null,
	message: DownloadsMessage,
	shares: { value: () => null, schema: Schema.Null, receives: ['Given'] },
	restore: false
}).make({
	init: () => null,
	update: {
		Given: ($, { file }) => $.run(Open.make({ file }).pipe(Command.map(DownloadsMessage.Answered))),
		Answered: ($, { unopened }) =>
			unopened
				? $.send(
						ToastProvider,
						failedToast(
							unopened,
							`${unopened} could not be opened`,
							'The address gave no file to save.'
						)
					)
				: $.model
	}
});
