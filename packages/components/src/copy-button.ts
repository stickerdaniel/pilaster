import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button } from './shadcn/button.ts';
import { CheckIcon, CopyIcon, Icon, XIcon } from './shadcn/icon.ts';
import { cn } from './shadcn/utils.ts';

const CopyMessage = UiSchema.TaggedEnum({
	Clicked: {},
	Copied: {},
	FailedCopy: {},
	ReadAnswer: {}
});

const CopyText = Command.make('CopyText', { args: { text: Schema.String } }, ({ text }) =>
	Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
		Effect.match({
			onSuccess: () => CopyMessage.Copied(),
			onFailure: () => CopyMessage.FailedCopy()
		})
	)
);

const ANSWERS = {
	none: { icon: CopyIcon, text: '' },
	copied: { icon: CheckIcon, text: 'Copied' },
	failed: { icon: XIcon, text: 'Copy failed' }
};

const LABEL = 'inline-flex items-center justify-center gap-1.5';

export const CopyButton = Html.component({
	name: 'CopyButton',
	props: Schema.Struct({
		text: Schema.String,
		label: Schema.String,
		named: Schema.optionalKey(Schema.Boolean),
		class: Schema.String
	}),
	model: Schema.Struct({
		answer: Schema.Literals(['none', 'copied', 'failed']),
		turn: Schema.Int
	}),
	message: CopyMessage,
	restore: false
}).make({
	init: () => ({ answer: 'none', turn: 0 }),
	update: {
		Clicked: ($) =>
			$.set({ answer: 'none', turn: $.model.turn + 1 }).run(CopyText.make({ text: $.props.text })),
		Copied: ($) => $.evolve({ answer: () => 'copied' as const }),
		FailedCopy: ($) => $.evolve({ answer: () => 'failed' as const }),
		ReadAnswer: ($) => $.evolve({ answer: () => 'none' as const })
	},
	subscriptions: ({ model: { answer, turn } }) => [
		answer !== 'none' &&
			Subscription.make('answered', turn, () =>
				Stream.fromEffect(Effect.as(Effect.sleep('2 seconds'), CopyMessage.ReadAnswer()))
			)
	],
	view: (h, { answer }) => {
		const { icon, text } = ANSWERS[answer];
		const { label, named } = h.props;
		const status = h.span.class('sr-only').attr('role', 'status').children(text);
		if (named)
			return h.span.class(cn('inline-flex', h.props.class)).children(
				Button(h, {
					variant: 'default',
					size: 'default',
					class: 'w-full',
					onPress: CopyMessage.Clicked()
				}).children(
					h.span
						.class('grid *:col-start-1 *:row-start-1')
						.children(
							h.span.class(cn(LABEL, text && 'invisible')).children(Icon(h, CopyIcon), label),
							text !== '' && h.span.class(LABEL).children(Icon(h, icon), text)
						)
				),
				status
			);
		return h.span.class(cn('relative -my-1.5 inline-flex shrink-0', h.props.class)).children(
			Button(h, {
				variant: 'ghost',
				size: 'icon-sm',
				class: 'text-muted-foreground',
				onPress: CopyMessage.Clicked()
			})
				.attr('aria-label', label)
				.children(Icon(h, icon)),
			status
		);
	}
});
