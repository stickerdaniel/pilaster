import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { failedToast, ToastProvider } from '#repo/components/internal';
import { Download } from '#repo/core/internal';

export const DownloadsMessage = UiSchema.TaggedEnum({
	Given: Download.fields,
	Answered: { name: Schema.String, isSaved: Schema.Boolean }
});

const Open = Command.make('OpenDownload', { args: Download.fields }, ({ href, name }) =>
	Effect.tryPromise(() => import('./frame.ts')).pipe(
		Effect.flatMap(({ openDownload }) => openDownload(href)),
		Effect.catch(() => Effect.succeed(false)),
		Effect.map((isSaved) => DownloadsMessage.Answered({ name, isSaved }))
	)
);

export const Downloads = Component.define({
	name: 'Downloads',
	model: Schema.Null,
	message: DownloadsMessage,
	shares: { value: () => null, schema: Schema.Null, receives: ['Given'] },
	restore: false
}).make({
	init: () => null,
	update: {
		Given: ($, file) => $.run(Open.make(file)),
		Answered: ($, { name, isSaved }) =>
			isSaved
				? $.model
				: $.send(
						ToastProvider,
						failedToast(
							name,
							`${name || 'The file'} could not be opened`,
							'The address gave no file to save.'
						)
					)
	}
});
