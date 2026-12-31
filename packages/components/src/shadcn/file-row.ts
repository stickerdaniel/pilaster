import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import { Mount, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Avatar as Loaded } from 'effect/ui/kit';
import { ClippedText } from '../clipped-text.ts';
import { Button } from './button.ts';
import { partText, sizeText } from './file-size.ts';
import { DownloadIcon } from './download-icon.ts';
import { CropIcon, ImageIcon, UndoIcon } from './file-icons.ts';
import { CircleAlertIcon, FileTextIcon, Icon, Trash2Icon, XIcon, type IconData } from './icon.ts';
import { Progress } from './progress.ts';
import { cn } from './utils.ts';

export type FileState<Msg> =
	| { readonly _tag: 'Waiting' }
	| { readonly _tag: 'Sending'; readonly sent: number; readonly secondsLeft?: number | undefined }
	| {
			readonly _tag: 'Failed';
			readonly sent: number;
			readonly reason: string;
			readonly onRetry: Msg;
	  }
	| { readonly _tag: 'Refused'; readonly reason: string }
	| { readonly _tag: 'There' }
	| { readonly _tag: 'Removed'; readonly onUndo: Msg; readonly text?: string | undefined };

const SHOWN = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];
const PIXELS = 168;
const WIDEST = 4;

const oneAtATime = Semaphore.makeUnsafe(1);

const drawOn = (canvas: HTMLCanvasElement, file: File) =>
	Effect.acquireUseRelease(
		Effect.tryPromise(() => createImageBitmap(file)),
		(picture) =>
			Effect.try(() => {
				const { width, height } = picture;
				const side = Math.min(width, height);
				const [seenX, seenY] = [Math.min(width, side * WIDEST), Math.min(height, side * WIDEST)];
				canvas.width = Math.round((PIXELS * seenX) / side);
				canvas.height = Math.round((PIXELS * seenY) / side);
				const pen = canvas.getContext('2d');
				if (pen) pen.imageSmoothingQuality = 'high';
				pen?.drawImage(
					picture,
					(width - seenX) / 2,
					(height - seenY) / 2,
					seenX,
					seenY,
					0,
					0,
					canvas.width,
					canvas.height
				);
			}),
		(picture) => Effect.sync(() => picture.close())
	).pipe(oneAtATime.withPermit, Effect.match({ onSuccess: () => true, onFailure: () => false }));

const DrawFile = Mount.makeStream(
	'DrawFile',
	{ args: { file: Schema.instanceOf(File) } },
	(canvas: HTMLCanvasElement, _, changes) =>
		Stream.mapEffect(changes, ({ file }) => drawOn(canvas, file))
);

const LocalMessage = UiSchema.TaggedEnum({ Drew: { drawn: Schema.Boolean } });

const LocalPicture = Html.component({
	name: 'LocalPicture',
	props: Schema.Struct({ file: Schema.instanceOf(File) }),
	model: Schema.Struct({ drawn: Schema.Boolean }),
	message: LocalMessage,
	restore: false
}).make({
	init: () => ({ drawn: false }),
	update: { Drew: ($, { drawn }) => $.evolve({ drawn }) },
	view: (h, { drawn }) =>
		h.span
			.class('contents')
			.children(
				!drawn && Icon(h, ImageIcon, 'size-4'),
				h.canvas
					.class(cn('absolute inset-0 size-full object-cover', !drawn && 'invisible'))
					.onMount(
						DrawFile({ file: h.props.file }).pipe(
							Mount.map((drawn) => LocalMessage.Drew({ drawn }))
						)
					)
			)
});

export type FilePicture = { readonly file: File } | { readonly src: string };

const pictureOf = <Msg>(h: Html.H<Msg>, type: string, picture: FilePicture | undefined) => {
	if (!picture || !SHOWN.includes(type))
		return Icon(h, type.startsWith('image/') ? ImageIcon : FileTextIcon, 'size-4');
	if ('file' in picture) return LocalPicture(h, { props: { file: picture.file } });
	return Loaded(h, {
		props: { src: picture.src },
		view: (loaded) =>
			loaded
				.root(h.span.class('contents'))
				.children(
					loaded.image(h.img.class('absolute inset-0 size-full object-cover').attr('alt', '')),
					loaded.fallback(h.span)?.children(Icon(h, ImageIcon, 'size-4'))
				)
	});
};

export interface TileShape {
	readonly width: number;
	readonly height: number;
}

const isWide = (shape: TileShape | undefined) => shape !== undefined && shape.width > shape.height;

export const tileIn = ({ width, height }: TileShape) => ({
	aspectRatio: `${width} / ${height}`,
	width: `min(100%, ${(3.5 * width) / height}rem)`
});

const WIDE = {
	gallery: '[--tile:4.5rem] @xl:[--tile:5.25rem]',
	single: '[--tile:5.25rem]',
	document: ''
};

const LOOKS = {
	gallery: {
		grid: 'grid-cols-[2.5rem_var(--tile,3.5rem)_minmax(0,1fr)_auto] gap-x-2 pr-1 @xl:grid-cols-[1.5rem_var(--tile,3.5rem)_13rem_minmax(0,1fr)_2rem] @xl:gap-x-3 @xl:pr-2 @xl:pl-1',
		col: 'col-start-2',
		tile: 'size-14',
		who: 'col-start-3',
		side: 'col-start-4 @xl:col-start-5',
		below:
			'col-span-full pr-2 pl-3 @xl:col-span-1 @xl:col-start-4 @xl:row-start-1 @xl:mt-0 @xl:px-0',
		undo: 'col-start-4 pr-2 @xl:justify-self-end @xl:pr-0'
	},
	single: {
		grid: 'grid-cols-[var(--tile,3.5rem)_minmax(0,1fr)_auto] gap-x-2 pr-1 pl-3 @xl:grid-cols-[var(--tile,3.5rem)_14.75rem_minmax(0,1fr)_auto] @xl:gap-x-3 @xl:pr-2',
		col: 'col-start-1',
		tile: 'size-14',
		who: 'col-start-2',
		side: 'col-start-3 @xl:col-start-4',
		below: 'col-span-full pr-2 @xl:col-span-1 @xl:col-start-3 @xl:row-start-1 @xl:mt-0 @xl:pr-0',
		undo: 'col-start-3 pr-2 @xl:col-start-4 @xl:pr-0'
	},
	document: {
		grid: 'min-h-16 grid-cols-[2.5rem_minmax(0,1fr)_auto] gap-x-3 pr-1 pl-3 @xl:pr-2',
		col: 'col-start-1',
		tile: 'size-10',
		who: 'col-start-2',
		side: 'col-start-3',
		below: 'col-span-full pr-2 @xl:col-span-1 @xl:col-start-2 @xl:pr-0',
		undo: 'col-start-3 pr-2 @xl:pr-0'
	}
};

const FINGER = 'max-md:size-10';
const SMALL = 'max-md:h-10';

const CLOSES = {
	Waiting: 'Cancel',
	Sending: 'Cancel',
	Failed: 'Remove',
	Refused: 'Dismiss'
};

const timeText = (seconds: number) =>
	seconds < 60
		? `${Math.max(1, Math.ceil(seconds))} s left`
		: `${Math.round(seconds / 60)} min left`;

const percentOf = (sent: number, size: number) =>
	size === 0 ? 0 : Math.floor((Math.min(sent, size) / size) * 100);

export const FileRowsHeader = <Msg>(
	h: Html.H<Msg>,
	{
		title,
		beside = '',
		shape
	}: {
		readonly title: string;
		readonly beside?: string;
		readonly shape?: TileShape | undefined;
	}
) =>
	h.div
		.class('@container rounded-t-md border-b bg-muted text-sm font-medium')
		.attr('data-slot', 'file-rows-header')
		.children(
			h.div
				.class(
					cn(
						'flex h-10 items-center px-3 @xl:grid @xl:grid-cols-[1.5rem_var(--tile,3.5rem)_13rem_minmax(0,1fr)_2rem] @xl:gap-x-3 @xl:pr-2 @xl:pl-1',
						isWide(shape) && WIDE.gallery
					)
				)
				.children(
					h.span
						.class('@xl:col-span-2 @xl:col-start-2')
						.children(
							title,
							beside !== '' && h.span.class('@xl:hidden').children(` and ${beside.toLowerCase()}`)
						),
					h.span.class('hidden @xl:block').children(beside)
				)
		);

export const FileRow = <Msg, R = never>(
	h: Html.H<Msg>,
	{
		as = 'li',
		look,
		name,
		type,
		size,
		state,
		about,
		picture,
		tile,
		shape,
		handle,
		description,
		actions = [],
		disabled = false,
		onCut,
		onDownload,
		onRemove
	}: {
		readonly as?: 'li' | 'div';
		readonly look: keyof typeof LOOKS;
		readonly name: string;
		readonly type: string;
		readonly size?: number | undefined;
		readonly state: FileState<NoInfer<Msg>>;
		readonly about?: string | undefined;
		readonly picture?: FilePicture | undefined;
		readonly tile?: View.Children<Msg, R>[number];
		readonly shape?: TileShape | undefined;
		readonly handle?: View.Children<Msg, R>[number];
		readonly description?: View.Children<Msg, R>[number];
		readonly actions?: View.Children<Msg, R>;
		readonly disabled?: boolean;
		readonly onCut?: NoInfer<Msg> | undefined;
		readonly onDownload?: NoInfer<Msg> | undefined;
		readonly onRemove?: NoInfer<Msg> | undefined;
	}
) => {
	const at = LOOKS[look];
	const { _tag } = state;
	const isWrong = _tag === 'Failed' || _tag === 'Refused';
	const percent = 'sent' in state ? percentOf(state.sent, size ?? 0) : 0;
	const whole = size === undefined ? '' : sizeText(size);
	const iconButton = (icon: IconData, verb: string, onPress: Msg, key = verb) =>
		Button(h, {
			variant: 'ghost',
			size: 'icon-sm',
			class: FINGER,
			props: { type: 'button', disabled, focusableWhenDisabled: true },
			onPress
		})
			.key(key)
			.attr('aria-label', `${verb} ${name}`)
			.children(Icon(h, icon));

	const line = {
		Waiting: () => `Waiting, ${whole}`,
		Sending: () =>
			[
				`${percent} %`,
				percent === 100 ? whole : partText('sent' in state ? state.sent : 0, size ?? 0),
				_tag === 'Sending' && state.secondsLeft !== undefined && timeText(state.secondsLeft)
			]
				.filter(Boolean)
				.join(', '),
		Failed: () => `Failed at ${percent} %`,
		Refused: () => 'Not added',
		There: () => [about, whole].filter(Boolean).join(', '),
		Removed: () => (_tag === 'Removed' && state.text) || 'Removed on save'
	}[_tag]();

	const reason =
		(_tag === 'Failed' || _tag === 'Refused') &&
		h.div
			.key('reason')
			.class('flex items-center justify-between gap-3')
			.children(
				h.p
					.class('text-sm text-pretty text-destructive-text')
					.attr('role', 'alert')
					.children(h.span.class('sr-only').children(`${name}: `), state.reason),
				_tag === 'Failed' &&
					Button(h, {
						variant: 'outline',
						size: 'sm',
						class: SMALL,
						props: { type: 'button', disabled, focusableWhenDisabled: true },
						onPress: state.onRetry
					})
						.attr('aria-label', `Try again: ${name}`)
						.children('Try again')
			);
	const below = _tag !== 'Removed' && (reason || description);
	const framed = look === 'document' ? undefined : shape;
	const [side, style] = framed ? ['', tileIn(framed)] : [at.tile, {}];
	const drawn = h.span
		.class(
			cn(
				'relative grid shrink-0 place-content-center overflow-hidden rounded-sm bg-muted text-muted-foreground after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-border',
				_tag === 'Refused' && 'bg-destructive/10 text-destructive-text',
				_tag !== 'There' && '[&_:is(canvas,img)]:opacity-55',
				_tag === 'Removed' && '[&_:is(canvas,img)]:grayscale',
				onCut === undefined ? cn('row-start-1', at.col, side) : 'size-full'
			)
		)
		.style(onCut === undefined ? style : {})
		.attr('aria-hidden', 'true')
		.children(
			_tag === 'Refused'
				? Icon(h, CircleAlertIcon, 'size-4')
				: pictureOf(h, type, look === 'document' ? undefined : picture)
		);
	const cuts = (onPress: NoInfer<Msg>) =>
		h.button
			.key('picture')
			.class(
				cn(
					'relative row-start-1 rounded-sm outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50',
					at.col,
					side
				)
			)
			.style(style)
			.attrs({ type: 'button', 'aria-label': `Change part: ${name}` })
			.disabled(disabled)
			.on('click', onPress)
			.children(
				drawn,
				h.span
					.class(
						'absolute -right-1.5 -bottom-1.5 grid size-6 place-content-center rounded-full border bg-background text-foreground shadow-xs'
					)
					.children(Icon(h, CropIcon, 'size-3.5'))
			);

	return h
		.el(as)
		.attrs({
			class: '@container not-first:border-t',
			'data-slot': 'file-row',
			'data-state': _tag.toLowerCase()
		})
		.children(
			h.div
				.class(
					cn(
						'grid items-center py-2',
						at.grid,
						isWide(shape) && WIDE[look],
						below && 'pb-3 @xl:pb-2'
					)
				)
				.children(
					handle && h.span.key('handle').class('col-start-1 row-start-1').children(handle),
					tile
						? h.span
								.key('tile')
								.class(
									cn(
										'row-start-1',
										at.col,
										!framed && at.tile,
										_tag === 'Removed' &&
											'[&_:is(canvas,img)]:opacity-55 [&_:is(canvas,img)]:grayscale'
									)
								)
								.children(tile)
						: onCut === undefined
							? drawn.key('picture')
							: cuts(onCut),
					h.div
						.key('who')
						.class(cn('row-start-1 flex min-w-0 flex-col', at.who))
						.children(
							h.div
								.class(
									cn(
										'text-sm font-medium',
										_tag === 'Removed' && 'font-normal text-muted-foreground line-through'
									)
								)
								.children(ClippedText(h, name)),
							h.span
								.class(
									cn(
										'text-xs text-muted-foreground tabular-nums',
										isWrong && 'text-destructive-text'
									)
								)
								.children(line),
							(_tag === 'Waiting' || _tag === 'Sending' || _tag === 'Failed') &&
								h.div.class('mt-1.5').children(
									Progress(h, {
										label: name,
										value: percent,
										max: 100,
										text: line,
										...(_tag === 'Failed' ? { color: 'bg-destructive' } : {})
									})
								)
						),
					below &&
						h.div
							.key('below')
							.class(
								cn('flex min-w-0 flex-col gap-2', _tag === 'Refused' ? 'mt-1' : 'mt-3', at.below)
							)
							.children(reason, description),
					_tag === 'Removed'
						? h.div
								.key('undo')
								.class(cn('row-start-1', at.undo))
								.children(
									Button(h, {
										variant: 'outline',
										size: 'sm',
										class: SMALL,
										props: { type: 'button', disabled, focusableWhenDisabled: true },
										onPress: state.onUndo
									})
										.attrs({ 'data-slot': 'file-row-undo', 'aria-label': `Undo: ${name}` })
										.children(Icon(h, UndoIcon), 'Undo')
								)
						: h.div
								.key('side')
								.class(cn('row-start-1 flex items-center justify-end @xl:gap-1', at.side))
								.children(
									...(_tag === 'There' ? actions : []),
									_tag === 'There' &&
										onDownload !== undefined &&
										iconButton(DownloadIcon, 'Download', onDownload),
									onRemove !== undefined &&
										(_tag === 'There'
											? iconButton(Trash2Icon, 'Remove', onRemove, 'away')
											: iconButton(XIcon, CLOSES[_tag], onRemove, 'away'))
								)
				)
		);
};
