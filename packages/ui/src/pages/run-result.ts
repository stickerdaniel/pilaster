import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { UiSchema, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button, DownloadIcon, Icon, sizeText, Skeleton } from '#repo/components/internal';
import { download } from '../files/frame.ts';
import { FileCalls } from '../resource/panel-queries.ts';

export const Result = UiSchema.TaggedEnum({
	Nothing: {},
	Text: { text: Schema.String },
	File: { name: Schema.String, size: Schema.Int },
	Erased: {},
	Closed: {},
	Unread: {}
});
export type Result = typeof Result.Type;

const isClosed = Schema.is(Schema.Struct({ rejection: Schema.Struct({ right: Schema.String }) }));

const ask = (id: string) =>
	Effect.gen(function* () {
		const { runs, whileSignedIn } = yield* FileCalls;
		const made = runs ? yield* whileSignedIn(runs.result(id)) : null;
		if (made?._tag !== 'File') return { result: made ?? Result.Nothing(), address: null };
		const { name, size, address } = made;
		return { result: Result.File({ name, size }), address };
	}).pipe(
		Effect.catch((failure) =>
			Effect.succeed({
				result: isClosed(failure) ? Result.Closed() : Result.Unread(),
				address: null
			})
		)
	);

export const readResult = (id: string) => Effect.map(ask(id), ({ result }) => result);

export const openResult = Effect.fnUntraced(function* (id: string) {
	const { result, address } = yield* ask(id);
	if (address === null) return { result, isOpen: result._tag !== 'Unread' };
	return { result, isOpen: (yield* download(address)) === '' };
});

const SHORT = 200;
const isLong = (text: string) => text.length > SHORT || text.includes('\n');

const TEXTS = {
	Nothing: 'Done.',
	Erased: 'Removed, because a record was deleted for good.',
	Unread: 'The server gives no answer.'
};

export const resultOf = <Msg>(
	h: Html.H<Msg>,
	result: Result | null,
	{
		title,
		onOpen,
		onRead
	}: {
		readonly title: string;
		readonly onOpen: NoInfer<Msg>;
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
	const button = (onPress: NoInfer<Msg>) =>
		Button(h, {
			variant: 'outline',
			size: 'sm',
			class: 'max-md:h-10',
			onPress
		});
	if (!result) return Skeleton(h, { class: 'mt-1 h-5 w-40' }).key('result');
	return Result.match(result, {
		Nothing: () => line(said(TEXTS.Nothing)),
		Erased: () => line(said(TEXTS.Erased)),
		Closed: () => line(said(`You may no longer use "${title}".`)),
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
						name,
						' ',
						h.span.class('ml-1 whitespace-nowrap text-muted-foreground').children(sizeText(size))
					),
				button(onOpen)
					.attr('aria-label', `Download ${name}`)
					.children(Icon(h, DownloadIcon), 'Download')
			)
	});
};
