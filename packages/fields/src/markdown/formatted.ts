import * as Schema from 'effect/Schema';
import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Mount, UiSchema } from 'effect/ui';
import { Html, Markdown } from 'effect/ui/html';
import { ChevronDownIcon, cn, Icon } from '#repo/components/internal';
import { Columns, Language } from '../parts.ts';
import { drawMarkup } from '../markup/on-demand.ts';
import { isLink, parsed } from './text.ts';

export const BOX =
	'@container flex min-w-0 flex-col rounded-md border border-input shadow-xs transition-field-colors dark:bg-input/30';

export const BAR =
	'sticky top-(--bar-height,0px) flex min-h-11.25 items-center gap-0.5 rounded-t-[calc(var(--radius-md)-1px)] border-b bg-background p-1.5 dark:bg-[linear-gradient(--alpha(var(--input)/30%)_0_0)]';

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

const WatchLength = Mount.makeStream('WatchLength', {}, (texts: HTMLElement) =>
	Stream.callback<boolean>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const measured = new ResizeObserver(() =>
					Queue.offerUnsafe(
						queue,
						[...texts.querySelectorAll('.formatted')].some(
							(text) => text.scrollHeight > text.clientHeight
						)
					)
				);
				measured.observe(texts);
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

const Text = Schema.Struct({ text: Schema.String, language: Schema.UndefinedOr(Language) });

export const FormattedText = Html.component({
	name: 'FormattedText',
	props: Schema.Struct({
		texts: Schema.Array(Text),
		writtenIn: Schema.Literals(['markdown', 'markup'])
	}),
	model: Schema.Struct({ isLong: Schema.Boolean, isWhole: Schema.Boolean }),
	message: Message,
	restore: false
}).make({
	init: () => ({ isLong: false, isWhole: false }),
	update: {
		Measured: ($, { isCut }) => ($.model.isWhole ? $.model : $.evolve({ isLong: () => isCut })),
		Toggled: ($) => $.evolve({ isWhole: (isWhole) => !isWhole })
	},
	view: (h, { isLong, isWhole }) => {
		const { texts, writtenIn } = h.props;
		const each = texts.map(({ text }) =>
			writtenIn === 'markup'
				? drawMarkup(h, text, isWhole ? 'whole' : 'start')
				: { drawn: Formatted(h, text), isCut: false }
		);
		const opens = isLong || isWhole || each.some(({ isCut }) => isCut);
		return h.div.children(
			h.div
				.onMount(WatchLength().pipe(Mount.map((isCut) => Message.Measured({ isCut }))))
				.children(
					Columns(h, texts, (_, index) =>
						h.div
							.class(cn('formatted leading-5.5 select-text', !isWhole && 'line-clamp-7'))
							.children(each[index]?.drawn)
					)
				),
			opens &&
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
		);
	}
});
