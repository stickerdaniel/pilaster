import * as Schema from 'effect/Schema';
import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Mount, UiSchema } from 'effect/ui';
import { Html, Markdown } from 'effect/ui/html';
import { ChevronDownIcon, cn, Icon } from '#repo/components';
import { isLink, parsed } from './text.ts';

export const BOX =
	'@container flex min-w-0 flex-col rounded-md border border-input shadow-xs transition-field-colors dark:bg-input/30';

export const BAR = 'flex min-h-11.25 items-center gap-0.5 border-b p-1.5';

export const TEXT =
	'min-h-26 px-3.5 pt-3 pb-4 text-base/6.25 outline-hidden select-text md:text-sm/5.5';

export const Formatted = <Msg>(h: Html.H<Msg>, text: string) =>
	Markdown.viewBlocks(h, parsed(text).document, {
		views: {
			Heading: (h, { level }, content) =>
				(h[`h${level === 1 ? 2 : level}`] as typeof h.h2).children(content),
			Image: (h, { alt }) => h.span.children(alt),
			Link: (h, { url }, content) =>
				isLink(url) ? h.a.attr('href', url).children(content) : h.span.children(content)
		}
	});

const WatchLength = Mount.makeStream('WatchLength', {}, (text: HTMLElement) =>
	Stream.callback<boolean>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const measured = new ResizeObserver(() =>
					Queue.offerUnsafe(queue, text.scrollHeight > text.clientHeight)
				);
				measured.observe(text);
				return measured;
			}),
			(measured) => Effect.sync(() => measured.disconnect())
		)
	)
);

const Message = UiSchema.TaggedEnum({
	Measured: { isCut: Schema.Boolean },
	Toggled: {}
});

export const FormattedText = Html.component({
	name: 'FormattedText',
	props: Schema.Struct({ text: Schema.String }),
	model: Schema.Struct({ isLong: Schema.Boolean, isWhole: Schema.Boolean }),
	message: Message,
	restore: false
}).make({
	init: () => ({ isLong: false, isWhole: false }),
	update: {
		Measured: ($, { isCut }) => ($.model.isWhole ? $.model : $.evolve({ isLong: () => isCut })),
		Toggled: ($) => $.evolve({ isWhole: (isWhole) => !isWhole })
	},
	view: (h, { isLong, isWhole }) =>
		h.div.children(
			h.div
				.class(cn('formatted leading-5.5 select-text', !isWhole && 'line-clamp-7'))
				.onMount(WatchLength().pipe(Mount.map((isCut) => Message.Measured({ isCut }))))
				.children(Formatted(h, h.props.text)),
			isLong &&
				h.button
					.class(
						'mt-2.5 flex items-center gap-1 rounded-sm font-medium outline-hidden hover:underline focus-visible:ring-3 focus-visible:ring-ring/50'
					)
					.attrs({ type: 'button', 'aria-expanded': isWhole ? 'true' : 'false' })
					.on('click', Message.Toggled())
					.children(
						isWhole ? 'Show less' : 'Show all',
						Icon(h, ChevronDownIcon, cn('size-3.5 text-muted-foreground', isWhole && 'rotate-180'))
					)
		)
});
