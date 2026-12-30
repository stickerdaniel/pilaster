import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Mount, UiSchema, type View } from 'effect/ui';
import { HtmlMount, type Html } from 'effect/ui/html';
import {
	Button,
	DownloadIcon,
	FileName,
	Icon,
	sizeText,
	Skeleton
} from '#repo/components/internal';
import { untilAnswered } from '../action/run.ts';
import { LateCalls } from '../resource/panel-queries.ts';

export const Result = UiSchema.TaggedEnum({
	Nothing: {},
	Text: { text: Schema.String },
	File: { name: Schema.String, size: Schema.Int },
	Erased: {},
	Closed: {},
	Unread: {}
});
export type Result = typeof Result.Type;

const isClosed = Schema.is(
	Schema.Struct({ rejection: Schema.Struct({ right: Schema.NullOr(Schema.String) }) })
);

export const askForResult = (id: string) =>
	Effect.flatMap(LateCalls, ({ runs, whileSignedIn }) =>
		runs ? whileSignedIn(untilAnswered(runs.result(id))) : Effect.succeed(null)
	).pipe(
		Effect.catch((failure) => Effect.succeed(isClosed(failure) ? Result.Closed() : Result.Unread()))
	);

export const readResult = (id: string) =>
	Effect.map(askForResult(id), (made) => (!made || made._tag === 'File' ? Result.Nothing() : made));

const SHORT = 200;
const isLong = (text: string) => text.length > SHORT || text.includes('\n');

export const NO_ANSWER = 'The server gives no answer.';
export const CLOSED = 'You may no longer open this result.';
const TEXTS = {
	Nothing: 'Done.',
	Erased: 'Removed, because a record was deleted for good.',
	Unread: NO_ANSWER
};

export const resultOf = <Msg>(
	h: Html.H<Msg>,
	result: Result | null,
	{
		title,
		isOpening,
		onSee,
		onOpen,
		onRead
	}: {
		readonly title: string;
		readonly isOpening: boolean;
		readonly onSee: (seen: boolean) => NoInfer<Msg>;
		readonly onOpen: (name: string) => NoInfer<Msg>;
		readonly onRead: NoInfer<Msg>;
	}
) => {
	const line = (...children: View.Children<Msg, never>) =>
		h.div
			.key('result')
			.class('mt-0.5 flex flex-wrap items-start justify-end gap-x-3 gap-y-2')
			.children(children);
	const said = (text: string) =>
		h.p.class('min-w-36 flex-1 text-pretty wrap-anywhere text-muted-foreground').children(text);
	const button = (onPress: NoInfer<Msg>, disabled = false) =>
		Button(h, {
			variant: 'outline',
			size: 'sm',
			class: 'max-md:h-10',
			props: { disabled, focusableWhenDisabled: true },
			onPress
		});
	if (!result)
		return Skeleton(h, { class: 'mt-1 h-5 w-40' })
			.key('unread')
			.onMount(HtmlMount.OnScreen({}).pipe(Mount.map(onSee)));
	return Result.match(result, {
		Nothing: () => line(said(TEXTS.Nothing)),
		Erased: () => line(said(TEXTS.Erased)),
		Closed: () => line(said(CLOSED)),
		Unread: () => line(said(TEXTS.Unread), button(onRead).children('Try again')),
		Text: ({ text }) =>
			isLong(text)
				? h.div
						.key('result')
						.class(
							'mt-2 max-h-60 overflow-y-auto overscroll-contain rounded-md border bg-muted/50 px-3 py-2 whitespace-pre-wrap wrap-anywhere outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50'
						)
						.attrs({ role: 'region', 'aria-label': title, tabindex: '0' })
						.children(text)
				: line(said(text === '' ? TEXTS.Nothing : text)),
		File: ({ name, size }) =>
			line(
				h.p
					.class('min-w-36 flex-1 wrap-anywhere')
					.children(
						FileName(h, name),
						' ',
						h.span.class('ml-1 whitespace-nowrap text-muted-foreground').children(sizeText(size))
					),
				button(onOpen(name), isOpening)
					.attr('aria-label', `${isOpening ? 'Opening' : 'Download'} ${name}`)
					.children(Icon(h, DownloadIcon), isOpening ? 'Opening' : 'Download')
			)
	});
};
