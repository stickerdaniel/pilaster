import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Mount, Renderer, Subscription, UiSchema, type Component } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import {
	Button,
	cn,
	Dialog,
	SurfaceContent,
	Drawer,
	DrawerContent,
	DrawerHandle,
	Icon,
	Kbd,
	MinusIcon,
	PlusIcon,
	Slider,
	XIcon
} from '#repo/components/internal';
import { isInPage } from '../../focus.ts';
import { Cut, Shot } from '../uploads.ts';
import { Gesture, ShowFile, WatchGestures } from './gestures.ts';
import {
	centredOn,
	firstPart,
	fits,
	isSmallest,
	isTooSmall,
	movedBy,
	pixelsOf,
	pulledTo,
	resizedTo,
	roomIn,
	shareOf,
	smallestOf,
	widthAt,
	type Part,
	type Room
} from './part.ts';
import { cutOut, sizeOf } from './picture-file.ts';

const Place = Schema.Struct({
	x: Schema.Finite,
	y: Schema.Finite,
	width: Schema.Finite,
	height: Schema.Finite
});
const Refused = Schema.Struct({ file: Schema.instanceOf(File), reason: Schema.String });
const Photo = Schema.Struct({
	file: Schema.instanceOf(File),
	width: Schema.Finite,
	height: Schema.Finite,
	part: Schema.NullOr(Place)
});
type Photo = typeof Photo.Type;

const Message = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	Measured: { photos: Schema.Array(Photo), refused: Schema.Array(Refused) },
	Moved: { gesture: Gesture },
	Nudged: { right: Schema.Finite, down: Schema.Finite },
	Sized: { share: Schema.Finite },
	Showed: { at: Schema.Int },
	Used: {},
	CutOne: { at: Schema.Int, shot: Schema.NullOr(Shot), reason: Schema.String },
	CutAll: {},
	Left: {},
	Settled: {}
});

const Events = UiSchema.TaggedEnum({
	Took: { shots: Schema.Array(Shot), refused: Schema.Array(Refused) },
	Closed: {}
});

const Strip = Html.ref('PhotoStrip', 'div');

const FocusPhoto = Command.make(
	'FocusPhoto',
	{ args: { ref: Renderer.Ref, at: Schema.Int } },
	({ ref, at }) =>
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map(Option.filter(isInPage)),
			Effect.map((strip) => {
				const photo = Option.getOrUndefined(strip)?.children[at];
				if (photo instanceof HTMLElement) photo.focus();
			})
		)
);

const STEP = 0.01;
const FAR = 10;
const SIZE_STEP = 10;
const FINGER = 'max-md:size-10';
const TAP = 'max-md:h-10 max-md:flex-1';
const TITLE = 'Choose the part that shows';
const CORNERS = [
	['upper left', 'top-0 left-0 cursor-nwse-resize'],
	['upper right', 'top-0 left-full cursor-nesw-resize'],
	['lower left', 'top-full left-0 cursor-nesw-resize'],
	['lower right', 'top-full left-full cursor-nwse-resize']
] as const;
const WAYS: Readonly<Record<string, readonly [number, number]>> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1]
};

const inOneLine = ({ width, height }: Pick<Part, 'width' | 'height'>) =>
	`${width}\u00a0×\u00a0${height}`;

const percent = (part: number, whole: number) => `${((100 * part) / whole).toFixed(3)}%`;

const aboutOf = (asked: readonly Photo[], fitting: readonly Photo[]) => {
	const [first] = asked;
	const [one, ...others] = fitting;
	if (!one)
		return asked.length === 1
			? (first?.file.name ?? '')
			: `${asked.length} photos need another shape.`;
	const all = asked.length + fitting.length;
	const need =
		asked.length === 1
			? `${first?.file.name} needs another shape.`
			: `${asked.length} of ${all} photos need another shape.`;
	return `${need} ${others.length === 0 ? `${one.file.name} fits as it is.` : 'The others fit as they are.'}`;
};

type DialogParts = Component.Headless.Parts<typeof Dialog>;
type Parts = Pick<DialogParts, 'title' | 'description' | 'close' | 'initialFocus'>;

export const CutPictures = Html.component({
	name: 'CutPictures',
	props: Schema.Struct({
		files: Schema.Array(Schema.instanceOf(File)),
		cut: Cut,
		shape: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
		leastWidth: Schema.UndefinedOr(Schema.Finite),
		most: Schema.Finite
	}),
	model: Schema.Struct({
		state: Schema.Literals(['Measures', 'Asks', 'Cuts', 'Done']),
		phone: Schema.Boolean,
		photos: Schema.Array(Photo),
		refused: Schema.Array(Refused),
		shots: Schema.Record(Schema.String, Shot),
		at: Schema.Int,
		held: Schema.NullOr(Schema.Struct({ gesture: Gesture, part: Place }))
	}),
	message: Message,
	events: Events,
	restore: false
}).make({
	init: () => ({
		state: 'Measures',
		phone: false,
		photos: [],
		refused: [],
		shots: {},
		at: 0,
		held: null
	}),
	update: ($, message) => {
		const { model, props } = $;
		const { photos, at } = model;
		const photo = photos[at];
		const part = photo?.part;
		const asks = model.state === 'Asks';
		const keep = (next: (room: Room, part: Part) => Part) =>
			asks && photo && part
				? $.evolve({
						photos: (photos) =>
							photos.with(at, {
								...photo,
								part: next(roomIn(photo, props.shape, props.leastWidth), part)
							})
					})
				: $.model;
		const end = (shots: readonly Shot[]) =>
			$.evolve({ state: () => 'Done', held: () => null }).emit(
				Events.Took({ shots, refused: model.refused })
			);
		const fitting = () =>
			photos.flatMap(({ file, part }) => (part ? [] : [{ file, cut: undefined }]));
		return Message.match(message, {
			ChangedPhone: ({ phone }) => $.evolve({ phone: () => phone }),
			Measured: ({ photos, refused }) => {
				const first = photos.findIndex(({ part }) => part !== null);
				const next = $.evolve({
					photos: () => photos,
					refused: () => refused,
					at: () => Math.max(0, first),
					state: () => (first < 0 ? 'Done' : 'Asks')
				});
				if (first >= 0) return next;
				const shots = photos.map(({ file }) => ({ file, cut: undefined }));
				return next.emit(Events.Took({ shots, refused })).emit(Events.Closed());
			},
			Moved: ({ gesture }) => {
				if (!photo || !part || !asks) return $.model;
				const { held } = model;
				const placeIn = ({ x, y }: { readonly x: number; readonly y: number }) => ({
					x: x * photo.width,
					y: y * photo.height
				});
				return Gesture.match(gesture, {
					Took: () => $.evolve({ held: () => ({ gesture, part }) }),
					Dragged: ({ to }) => {
						if (held?.gesture._tag !== 'Took') return $.model;
						const { what, corner, at: from } = held.gesture;
						const [now, then] = [placeIn(to), placeIn(from)];
						return keep((room) =>
							what === 'corner'
								? pulledTo(room, held.part, corner, now)
								: movedBy(room, held.part, { x: now.x - then.x, y: now.y - then.y })
						);
					},
					Spread: ({ by }) =>
						held ? keep((room) => resizedTo(room, held.part, held.part.width * by)) : $.model,
					Tapped: ({ at }) => keep((room, part) => centredOn(room, part, placeIn(at))),
					Released: () => $.evolve({ held: () => null })
				});
			},
			Nudged: ({ right, down }) =>
				keep((room, part) => {
					const step = Math.max(room.size.width, room.size.height) * STEP;
					return movedBy(room, part, { x: right * step, y: down * step });
				}),
			Sized: ({ share }) => keep((room, part) => resizedTo(room, part, widthAt(room, share))),
			Showed: ({ at }) =>
				photos[at]?.part
					? $.evolve({ at: () => at }).run(
							FocusPhoto.make({
								ref: Strip,
								at: photos.slice(0, at).filter(({ part }) => part).length
							}).pipe(Command.asNoop)
						)
					: $.model,
			Used: () => {
				if (!asks) return $.model;
				const { cut } = props;
				const isSame =
					cut &&
					part &&
					(['x', 'y', 'width', 'height'] as const).every((side) => cut.part[side] === part[side]);
				return isSame ? end([]) : $.evolve({ state: () => 'Cuts' });
			},
			CutOne: ({ at, shot, reason }) => {
				const file = photos[at]?.file;
				return $.evolve({
					shots: (shots) => (shot ? { ...shots, [at]: shot } : shots),
					refused: (refused) => (shot || !file ? refused : [...refused, { file, reason }])
				});
			},
			CutAll: () =>
				end(
					photos.flatMap(({ file, part }, at) => {
						const shot = part ? model.shots[at] : { file, cut: undefined };
						return shot ? [shot] : [];
					})
				),
			Left: () => (asks || model.state === 'Cuts' ? end(fitting()) : $.model),
			Settled: () => $.emit(Events.Closed())
		});
	},
	subscriptions: ({ props, model: { state, photos } }) => [
		HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) => Message.ChangedPhone({ phone })),
		state === 'Measures' &&
			Subscription.make('measure', [], () =>
				Stream.fromEffect(
					Effect.map(
						Effect.forEach(props.files, (file) => Effect.result(measured(file, props))),
						(found) =>
							Message.Measured({
								photos: found.flatMap((each) => (each._tag === 'Success' ? [each.success] : [])),
								refused: found.flatMap((each, at) => {
									const file = props.files[at];
									return each._tag === 'Failure' && file
										? [{ file, reason: each.failure.reason }]
										: [];
								})
							})
					)
				)
			),
		state === 'Cuts' &&
			Subscription.make('cut', [], () =>
				Stream.fromIterable(photos.entries()).pipe(
					Stream.filter(([, { part }]) => part !== null),
					Stream.mapEffect(([at, { file, part, ...size }]) => {
						if (!part) return Effect.succeed(Message.CutOne({ at, shot: null, reason: '' }));
						const pixels = pixelsOf(roomIn(size, props.shape, props.leastWidth), part);
						return Effect.match(cutOut(file, pixels, props.most), {
							onSuccess: (cut) =>
								Message.CutOne({
									at,
									shot: { file: cut, cut: { whole: file, part } },
									reason: ''
								}),
							onFailure: ({ reason }) => Message.CutOne({ at, shot: null, reason })
						});
					}),
					Stream.concat(Stream.make(Message.CutAll()))
				)
			)
	],
	view: (h, { state, phone, photos, shots, at }) => {
		const { shape, leastWidth } = h.props;
		const open = state === 'Asks' || state === 'Cuts';
		const isCutting = state === 'Cuts';
		const asked = photos.filter(({ part }) => part !== null);
		const fitting = photos.filter(({ part }) => part === null);
		const photo = photos[at];

		const thumb = ({ file, part, width, height }: Photo) =>
			part &&
			h.img
				.key('photo')
				.class('absolute max-w-none')
				.attrs({ alt: '', decoding: 'async' })
				.style({
					width: percent(width, part.width),
					height: percent(height, part.height),
					left: percent(-part.x, part.width),
					top: percent(-part.y, part.height)
				})
				.onMount(ShowFile({ file }));

		const stage = (parts: Parts, { file, part, width, height }: Photo) => {
			if (!part) return undefined;
			const place = {
				left: percent(part.x, width),
				top: percent(part.y, height),
				width: percent(part.width, width),
				height: percent(part.height, height)
			};
			const line = (own: string) => h.span.class(cn('absolute bg-white/45', own));
			return h.div
				.class(
					'flex h-(--stage) shrink-0 items-center justify-center border-y bg-muted p-3 [--stage:clamp(10rem,100dvh-25rem,19rem)] md:[--stage:clamp(10rem,100dvh-22rem,26rem)] dark:bg-background'
				)
				.children(
					h.div
						.key(`photo ${at}`)
						.class('relative touch-none select-none')
						.attrs({ 'data-swipe-ignore': '', 'data-slot': 'photo' })
						.style({
							aspectRatio: `${width} / ${height}`,
							width: `min(100%, calc((var(--stage) - 1.625rem) * ${width / height}))`
						})
						.onMount(WatchGestures().pipe(Mount.map((gesture) => Message.Moved({ gesture }))))
						.children(
							h.div
								.class('absolute inset-0 overflow-hidden')
								.children(
									h.img
										.class('absolute inset-0 size-full')
										.attrs({ alt: '', draggable: 'false' })
										.onMount(ShowFile({ file })),
									h.div.class('absolute shadow-[0_0_0_200rem_rgb(9_9_11/0.58)]').style(place)
								),
							parts
								.initialFocus(h.div)
								.class(
									'absolute cursor-move border-2 border-white ring-1 ring-black/30 outline-hidden focus-visible:ring-3 focus-visible:ring-ring/70 dark:focus-visible:ring-ring'
								)
								.attrs({
									role: 'group',
									tabindex: '0',
									'aria-label': 'The part that shows',
									'data-part': ''
								})
								.style(place)
								.on(
									'keydown',
									({ key, shift, alt, ctrl, meta }) => {
										if (alt || ctrl || meta) return undefined;
										if (key === 'Enter') return Message.Used();
										const way = WAYS[key];
										if (way) {
											const [right, down] = way.map((by) => by * (shift ? FAR : 1));
											return Message.Nudged({ right: right ?? 0, down: down ?? 0 });
										}
										const room = roomIn({ width, height }, shape, leastWidth);
										const by = '+='.includes(key) ? SIZE_STEP : '-_'.includes(key) ? -SIZE_STEP : 0;
										return by === 0
											? undefined
											: Message.Sized({ share: shareOf(room, part) + by });
									},
									{ preventDefault: true }
								)
								.children(
									line('inset-y-0 left-1/3 w-px'),
									line('inset-y-0 left-2/3 w-px'),
									line('inset-x-0 top-1/3 h-px'),
									line('inset-x-0 top-2/3 h-px'),
									CORNERS.map(([corner, own]) =>
										h.span
											.key(corner)
											.class(
												cn(
													'absolute size-3.5 -translate-1/2 rounded-full border-2 border-primary bg-background shadow-sm after:absolute after:-inset-2 max-md:size-5 max-md:after:-inset-3 dark:bg-foreground',
													own
												)
											)
											.attr('data-corner', corner)
									)
								)
						)
				);
		};

		const strip = () =>
			h.div
				.ref(Strip)
				.class(
					'grid shrink-0 auto-cols-[calc((100%-2rem)/5)] grid-flow-col gap-2 overflow-x-auto px-4 pt-4 pb-1 outline-hidden md:auto-cols-[calc((100%-3rem)/5)] md:gap-3'
				)
				.attrs({
					role: 'listbox',
					'aria-label': 'Photos',
					'aria-orientation': 'horizontal',
					tabindex: '-1'
				})
				.children(
					photos.map(
						(each, number) =>
							each.part &&
							h.button
								.key(`photo ${number}`)
								.class(
									cn(
										'relative w-full overflow-hidden rounded-sm bg-muted outline-offset-2 after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-border focus-visible:outline-3 focus-visible:outline-ring/70',
										number === at ? 'outline-2 outline-primary' : 'outline-hidden'
									)
								)
								.style({ aspectRatio: `${shape.width} / ${shape.height}` })
								.attrs({
									type: 'button',
									role: 'option',
									'aria-selected': number === at ? 'true' : 'false',
									'aria-label': each.file.name,
									tabindex: number === at ? '0' : '-1'
								})
								.on('click', Message.Showed({ at: number }))
								.on(
									'keydown',
									({ key }) => {
										const all = photos.flatMap(({ part }, at) => (part ? [at] : []));
										const now = all.indexOf(number);
										const to =
											key === 'ArrowRight' || key === 'ArrowDown'
												? all[now + 1]
												: key === 'ArrowLeft' || key === 'ArrowUp'
													? all[now - 1]
													: key === 'Home'
														? all[0]
														: key === 'End'
															? all.at(-1)
															: undefined;
										return to === undefined ? undefined : Message.Showed({ at: to });
									},
									{ preventDefault: true }
								)
								.children(thumb(each))
					)
				);

		const controls = ({ part, ...size }: Photo) => {
			if (!part) return undefined;
			const room = roomIn(size, shape, leastWidth);
			const share = shareOf(room, part);
			const isFixed = isCutting || room.least === room.most;
			const stops = leastWidth !== undefined && isSmallest(room, part);
			const least = smallestOf(shape, leastWidth ?? 0);
			const { width, height } = pixelsOf(room, part);
			const done = Object.keys(shots).length + 1;
			const step = (icon: typeof PlusIcon, label: string, by: number, isOver: boolean) =>
				Button(h, {
					variant: 'ghost',
					size: 'icon-sm',
					class: FINGER,
					props: { type: 'button', disabled: isFixed || isOver, focusableWhenDisabled: true },
					onPress: Message.Sized({ share: share + by })
				})
					.attr('aria-label', label)
					.children(Icon(h, icon));
			return h.div
				.class(
					'flex shrink-0 flex-col gap-1 px-4 py-3 md:flex-row-reverse md:items-center md:justify-between md:gap-8'
				)
				.children(
					h.div.class('flex items-center gap-2 md:w-72 md:shrink-0').children(
						h.span.class('mr-1 font-medium').attr('aria-hidden', 'true').children('Size'),
						step(MinusIcon, 'Smaller', -SIZE_STEP, share < 0.5),
						Slider(h, {
							class: 'mx-2 min-w-0 flex-1',
							label: 'Size',
							text: `${width} × ${height} pixels`,
							value: Math.round(share),
							disabled: isFixed,
							onMove: (share) => Message.Sized({ share })
						}),
						step(PlusIcon, 'Larger', SIZE_STEP, share > 99.5)
					),
					h.p
						.class(cn('text-pretty', stops ? 'text-foreground' : 'text-muted-foreground'))
						.attr('role', 'status')
						.children(
							isCutting
								? asked.length === 1
									? 'Cutting the photo.'
									: `Cutting photo ${Math.min(done, asked.length)} of ${asked.length}.`
								: stops || room.least === room.most
									? `${inOneLine(least)} pixels is the smallest part.`
									: 'Drag the frame or one of its corners.'
						)
				);
		};

		const keys = () =>
			h.div
				.class('flex items-center gap-4 text-xs text-muted-foreground max-md:hidden')
				.attr('aria-hidden', 'true')
				.children(
					[
						['Move', '←', '↑', '↓', '→'],
						['Size', '+', '−']
					].map(([what, ...names]) =>
						h.span
							.key(what ?? '')
							.class('flex items-center gap-1')
							.children(
								names.map((name) => Kbd(h).key(name).children(name)),
								h.span.class('ml-1').children(what ?? '')
							)
					)
				);

		const content = (parts: Parts) => [
			h.div
				.class('flex shrink-0 flex-col gap-1.5 p-4 max-md:text-center md:pr-12')
				.children(
					parts.title(h.h2.class('font-medium')).children(TITLE),
					parts
						.description(h.p.class('break-words text-muted-foreground max-md:text-balance'))
						.children(aboutOf(asked, fitting))
				),
			h.div
				.class('flex min-h-0 flex-col overflow-y-auto overscroll-contain outline-hidden')
				.attr('tabindex', '-1')
				.children(
					photo && stage(parts, photo),
					asked.length > 1 && strip(),
					photo && controls(photo)
				),
			h.div
				.class('flex shrink-0 items-center justify-between gap-6 border-t bg-muted/50 p-4')
				.children(
					keys(),
					h.div.class('flex flex-1 justify-end gap-2').children(
						Button(h, {
							variant: 'outline',
							size: 'default',
							class: TAP,
							element: parts.close(h.button)
						}).children('Cancel'),
						Button(h, {
							variant: 'default',
							size: 'default',
							class: TAP,
							props: { type: 'button', disabled: isCutting, focusableWhenDisabled: true },
							onPress: Message.Used()
						})
							.attr('aria-busy', isCutting ? 'true' : undefined)
							.children(asked.length > 1 ? `Use these ${asked.length} parts` : 'Use this part')
					)
				)
		];
		const onEmit = {
			RequestedOpen: () => undefined,
			RequestedClose: () => Message.Left(),
			Settled: ({ open }: { readonly open: boolean }) => (open ? undefined : Message.Settled())
		};
		return phone
			? Drawer(h, {
					key: 'sheet',
					props: { open },
					onEmit: { ...onEmit, Snapped: () => undefined },
					view: (drawer) => DrawerContent(h, drawer).children(DrawerHandle(h), ...content(drawer))
				})
			: Dialog(h, {
					key: 'dialog',
					props: { open },
					onEmit,
					view: (dialog) =>
						SurfaceContent(h, dialog, { shape: 'dialog', class: 'sm:max-w-2xl' }).children(
							...content(dialog),
							Button(h, {
								variant: 'ghost',
								size: 'icon-sm',
								class: 'absolute top-2.5 right-2',
								element: dialog.close(h.button)
							})
								.attr('aria-label', 'Close')
								.children(Icon(h, XIcon))
						)
				});
	}
});

interface Limits {
	readonly cut: Cut | undefined;
	readonly shape: { readonly width: number; readonly height: number };
	readonly leastWidth: number | undefined;
}

const measured = (file: File, { cut, shape, leastWidth }: Limits) =>
	Effect.flatMap(sizeOf(file), (size) => {
		const least = smallestOf(shape, leastWidth ?? 0);
		if (isTooSmall(size, shape, leastWidth))
			return Effect.fail({
				reason: `It has ${inOneLine(size)} pixels, the least is ${inOneLine(least)}.`
			});
		const part =
			cut?.part ?? (fits(size, shape) ? null : firstPart(roomIn(size, shape, leastWidth)));
		return Effect.succeed({ file, ...size, part });
	});
