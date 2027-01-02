import * as ByteSize from 'effect/ByteSize';
import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, UiSchema, type View } from 'effect/ui';
import { Html, HtmlFiles } from 'effect/ui/html';
import { type ButtonElement, FileDrop as FileDropPrimitive } from 'effect/ui/kit';
import { PasteAtFocus } from './paste-at-focus.ts';
import { Button } from './shadcn/button.ts';
import { labelOf, noteOf } from './form-field.ts';
import { sizeText } from './file-size.ts';
import { CameraIcon, ImageIcon, ImagePlusIcon } from './file-icons.ts';
import { FileTextIcon, Icon, PlusIcon } from './icon.ts';
import { cn } from './shadcn/utils.ts';

export interface FileLimits {
	readonly accept?: readonly string[];
	readonly maxSize?: ByteSize.ByteSize;
	readonly most?: number;
	readonly count?: number;
}

export interface RefusedFile {
	readonly file: File;
	readonly reason: string;
}

export interface ChosenFiles {
	readonly files: readonly File[];
	readonly refused: readonly RefusedFile[];
}

const KINDS: Readonly<Record<string, string>> = {
	'image/*': 'picture',
	'video/*': 'video',
	'audio/*': 'sound',
	'image/jpeg': 'JPG',
	'image/webp': 'WebP',
	'image/svg+xml': 'SVG',
	'text/plain': 'TXT'
};

const oneOf = new Intl.ListFormat('en-GB', { type: 'disjunction' });

const kindsIn = (accept: readonly string[]) =>
	oneOf.format(
		new Set(accept.map((token) => KINDS[token] ?? token.replace(/^\.|^.*\//, '').toUpperCase()))
	);

const isKind = (type: string, token: string) =>
	token.endsWith('/*') ? type.startsWith(token.slice(0, -1)) : type === token;

const takes = ({ name, type }: File, accept: readonly string[]) =>
	accept.length === 0 ||
	accept.some((token) =>
		token.startsWith('.')
			? name.toLowerCase().endsWith(token.toLowerCase())
			: isKind(type.toLowerCase(), token.toLowerCase())
	);

const mayTake = (types: readonly string[], accept: readonly string[]) =>
	types.length === 0 ||
	accept.length === 0 ||
	accept.some((token) => token.startsWith('.')) ||
	types.some((type) => type === '' || accept.some((token) => isKind(type, token.toLowerCase())));

const tooLarge = (size: number, limit: number) => {
	const [has, most] = [sizeText(size), sizeText(limit)];
	return has === most
		? `It has ${size.toLocaleString('en')} bytes, the limit is ${limit.toLocaleString('en')} bytes.`
		: `It has ${has}, the limit is ${most}.`;
};

export const sortedFiles = (
	chosen: readonly File[],
	{ accept = [], maxSize, most = 1, count = 0 }: FileLimits
): ChosenFiles => {
	const limit = maxSize === undefined ? Infinity : ByteSize.toNumberUnsafe(maxSize);
	const files: File[] = [];
	const refused: RefusedFile[] = [];
	const free = most === 1 ? 1 : most - count;
	for (const file of chosen) {
		const reason = !takes(file, accept)
			? `It is no ${kindsIn(accept)}.`
			: file.size > limit
				? tooLarge(file.size, limit)
				: most === 1 && chosen.length > 1
					? 'Only one file fits here.'
					: files.length >= free
						? `Only ${most} files fit here.`
						: undefined;
		if (reason === undefined) files.push(file);
		else refused.push({ file, reason });
	}
	return { files, refused };
};

const typesOver = ({ dataTransfer }: DragEvent) =>
	dataTransfer?.types.includes('Files')
		? [...dataTransfer.items].filter(({ kind }) => kind === 'file').map(({ type }) => type)
		: null;

const filesOverPage = Stream.callback<readonly string[] | null>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listening = new AbortController();
			const { signal } = listening;
			const page = globalThis.window;
			let entered: EventTarget | null = null;
			const end = () => Queue.offerUnsafe(queue, null);
			const isOver = (event: DragEvent) => {
				const types = typesOver(event);
				if (!types) return;
				entered = event.target;
				if (!event.defaultPrevented) {
					event.preventDefault();
					if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
				}
				Queue.offerUnsafe(queue, types);
			};
			page?.addEventListener('dragenter', isOver, { signal });
			page?.addEventListener('dragover', isOver, { signal });
			page?.addEventListener(
				'dragleave',
				({ target }) => {
					if (target === entered) end();
				},
				{ signal }
			);
			page?.addEventListener('drop', end, { signal });
			page?.addEventListener('dragend', end, { signal });
			return () => listening.abort();
		}),
		(release) => Effect.sync(release)
	)
).pipe(
	Stream.debounce('1 millis'),
	Stream.changesWith((before, after) => before?.join() === after?.join())
);

const Files = Schema.Array(Schema.instanceOf(File));

const AroundMessage = UiSchema.TaggedEnum({
	ChangedDrag: { types: Schema.NullOr(Schema.Array(Schema.String)) },
	Clicked: { photo: Schema.Boolean },
	Took: { files: Files }
});

const Around = Html.component({
	name: 'AroundFileDrop',
	props: Schema.Struct({
		accept: Schema.Array(Schema.String),
		multiple: Schema.Boolean,
		disabled: Schema.Boolean
	}),
	model: Schema.Struct({ types: Schema.NullOr(Schema.Array(Schema.String)) }),
	message: AroundMessage,
	events: UiSchema.TaggedEnum({ Took: { files: Files } }),
	restore: false
}).make({
	init: () => ({ types: null }),
	update: {
		ChangedDrag: ($, { types }) => $.evolve({ types: () => types }),
		Clicked: ($, { photo }) => {
			const { accept, multiple, disabled } = $.props;
			return disabled
				? $.model
				: $.run(
						HtmlFiles.pick(({ files }) => AroundMessage.Took({ files }), {
							accept,
							...(photo ? { capture: 'environment' } : { multiple })
						})
					);
		},
		Took: ($, { files }) =>
			$.props.disabled || files.length === 0 ? $.model : $.emit({ _tag: 'Took', files })
	},
	subscriptions: () => [
		Subscription.make(
			'dragged',
			Stream.map(filesOverPage, (types) => AroundMessage.ChangedDrag({ types }))
		)
	],
	parts: (p, { types }) => {
		const picking = (photo: boolean) =>
			p.part('button', (button) =>
				button
					.attr('type', 'button')
					.disabled(p.props.disabled)
					.on('click', AroundMessage.Clicked({ photo }))
			);
		return { types, trigger: picking(false), photo: picking(true) };
	}
});

const TILE =
	'relative grid size-10 shrink-0 place-content-center rounded-sm bg-muted text-muted-foreground after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-border';
const PHONE_BUTTON = 'max-md:h-10 max-md:flex-1';
const NO_TEXT = 'max-md:hidden';
const NO_PHONE = 'md:hidden';

const LIT = {
	idle: '',
	takes: 'border-ring ring-3 ring-ring/50',
	over: 'border-primary bg-muted ring-1 ring-primary',
	refuses: 'bg-muted/50'
};

const hasOwn = ({ text, files }: Html.PastePayload) =>
	files.length > 0 && (text === '' || files.some(({ name }) => text.includes(name)));

type FileDropLight = keyof typeof LIT;

export interface FileDropParts<Msg> {
	readonly trigger: <R = never>(button: ButtonElement<Msg, R>) => ButtonElement<Msg, R>;
	readonly lit: FileDropLight;
}

export const FileDrop = <Msg, R = never>(
	h: Html.H<Msg>,
	{
		id,
		noun,
		invites = 'Drop to add it',
		foot = 'inside',
		also,
		disabled = false,
		autofocus = false,
		rows,
		look,
		onChoose,
		...limits
	}: FileLimits & {
		readonly id: string;
		readonly noun: string;
		readonly invites?: string;
		readonly foot?: 'inside' | 'below';
		readonly also?: View.Children<Msg, R>[number];
		readonly disabled?: boolean;
		readonly autofocus?: boolean;
		readonly rows?: ((drop: FileDropParts<Msg>) => View.Children<Msg, R>) | undefined;
		readonly look?: ((drop: FileDropParts<Msg>) => View.Children<Msg, R>) | undefined;
		readonly onChoose: (chosen: ChosenFiles) => NoInfer<Msg>;
	}
) => {
	const { accept = [], maxSize, most = 1, count = 0 } = limits;
	const isSeveral = most > 1;
	const hasPictures = accept.some((token) => token.startsWith('image/'));
	const choose = ({ files }: { readonly files: readonly File[] }) =>
		onChoose(sortedFiles(files, limits));
	const kinds = accept.length === 0 ? 'Any file' : kindsIn(accept);
	const limit =
		maxSize === undefined
			? ''
			: `, up to ${sizeText(ByteSize.toNumberUnsafe(maxSize))}${isSeveral ? ' each' : ''}`;
	const upTo = isSeveral && !rows && Number.isFinite(most) ? `Up to ${most} ${noun}. ` : '';

	return Around(h, {
		key: id,
		props: { accept, multiple: isSeveral, disabled },
		onEmit: { Took: choose },
		view: ({ types, trigger, photo }) =>
			FileDropPrimitive(h, {
				props: { multiple: isSeveral, disabled },
				onEmit: { Picked: choose, Rejected: choose },
				view: (drop) => {
					const lit =
						types === null || disabled
							? 'idle'
							: !mayTake(types, accept)
								? 'refuses'
								: drop.dragOver
									? 'over'
									: 'takes';
					const hint = h.p
						.id(`${id}-takes`)
						.class(
							cn(
								'text-sm text-pretty text-muted-foreground',
								lit === 'over' && 'font-medium text-foreground'
							)
						)
						.children(
							lit === 'over'
								? invites
								: lit === 'refuses'
									? `Takes ${kinds} files only`
									: [
											`${upTo}${kinds}${limit}.`,
											h.span
												.key('ways')
												.class(NO_TEXT)
												.children(` Drop or paste ${isSeveral ? 'them' : 'it'} here.`)
										]
						);
					const buttonOf = (...text: View.Children<Msg, never>) =>
						Button(h, {
							variant: 'outline',
							size: rows ? 'default' : 'sm',
							class: PHONE_BUTTON,
							props: { disabled }
						})
							.attr('aria-describedby', `${id}-takes ${noteOf(id)}`)
							.children(...text);
					const photoButton = () =>
						photo(buttonOf(Icon(h, CameraIcon), 'Take photo'))
							.key('photo')
							.class(cn(NO_PHONE, PHONE_BUTTON));
					const buttons = [
						trigger(
							!rows
								? buttonOf(
										Icon(h, hasPictures ? ImagePlusIcon : FileTextIcon, NO_PHONE),
										`Choose ${noun}`
									)
								: hasPictures
									? buttonOf(
											Icon(h, ImagePlusIcon, NO_PHONE),
											Icon(h, PlusIcon, NO_TEXT),
											h.span.children(
												h.span.class(NO_TEXT).children('Add'),
												h.span.class(NO_PHONE).children('Choose'),
												` ${noun}`
											)
										)
									: buttonOf(Icon(h, PlusIcon), `Add ${noun}`)
						)
							.key('choose')
							.attr('autofocus', autofocus ? '' : undefined),
						hasPictures && photoButton()
					];
					const root = drop
						.root(h.div)
						.attrs({
							id,
							role: 'group',
							tabindex: '-1',
							'aria-labelledby': labelOf(id),
							'data-slot': 'file-drop',
							'data-drag': lit === 'idle' ? undefined : lit
						})
						.onMount(PasteAtFocus())
						.on('paste', (pasted) => (!disabled && hasOwn(pasted) ? choose(pasted) : undefined), {
							preventDefault: true
						});
					const parts = { trigger, lit } satisfies FileDropParts<Msg>;
					if (look) return root.class('min-w-0 rounded-md outline-hidden').children(...look(parts));
					const box = cn('min-w-0 rounded-md border outline-hidden', LIT[lit]);

					if (!rows)
						return root
							.class(cn(box, lit === 'idle' && 'border-dashed border-foreground/24'))
							.children(
								h.div
									.class(
										'grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-3 px-3 py-2 md:min-h-16 md:grid-cols-[2.5rem_minmax(0,1fr)_auto] md:pr-2'
									)
									.children(
										h.span
											.class(cn(TILE, lit === 'over' && 'bg-background text-foreground'))
											.children(
												Icon(
													h,
													hasPictures ? (isSeveral ? ImagePlusIcon : ImageIcon) : FileTextIcon,
													'size-4'
												)
											),
										hint,
										h.div
											.class(
												cn(
													'flex gap-2 max-md:col-span-full max-md:-mx-3 max-md:mt-2 max-md:border-t max-md:border-dashed max-md:p-3 max-md:pb-1',
													(lit === 'over' || lit === 'refuses') && 'md:invisible'
												)
											)
											.children(buttons)
									)
							);

					const adds =
						(isSeveral || count === 0) &&
						h.div
							.class(
								cn(
									'flex gap-2 max-md:flex-col md:items-center md:gap-3',
									foot === 'inside' ? 'border-t p-3' : 'pt-3'
								)
							)
							.children(h.div.class('flex gap-2').children(buttons), hint);
					const replaces =
						!adds &&
						!isSeveral &&
						h.div
							.class(cn('flex flex-wrap gap-2 border-t p-3', NO_PHONE))
							.children(
								also,
								trigger(buttonOf('Replace')).key('replace').attr('aria-label', `Replace ${noun}`),
								hasPictures && photoButton(),
								h.span.class('sr-only').children(hint)
							);
					return foot === 'inside'
						? root.class(box).children(...rows(parts), adds || replaces)
						: root
								.class(cn('min-w-0 rounded-md outline-hidden', LIT[lit]))
								.children(h.div.class('rounded-md border').children(...rows(parts)), adds);
				}
			})
	});
};
