import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Mount, Renderer, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Popover, Select, Toggle, Toolbar } from 'effect/ui/kit';
import type { Node } from 'prosemirror-model';
import { EditorView } from 'prosemirror-view';
import {
	BoldIcon,
	Button,
	ChevronDownIcon,
	cn,
	CodeXmlIcon,
	Field,
	Icon,
	Input,
	ItalicIcon,
	labelOf,
	LinkIcon,
	ListIcon,
	ListOrderedIcon,
	noteOf,
	SelectContent,
	Textarea
} from '#repo/components/internal';
import { caretAt, commandOf, Format, formatOf, replaced, start, Step, Style } from './commands.ts';
import { open, schema, write } from './document.ts';
import { BAR, BOX, TEXT } from './formatted.ts';
import { goTo, placeIn } from './place.ts';
import { isLink } from './text.ts';
import { wordLists } from './word-lists.ts';

const Edit = Schema.Struct({ text: Schema.NullOr(Schema.String), format: Format });

const FormattedText = Html.customElement({
	tag: 'formatted-text',
	events: { edited: Edit, linked: Schema.Struct({}) }
});

const Given = Schema.Struct({ text: Schema.NullOr(Schema.String), busy: Schema.Boolean });

interface Editor {
	readonly view: EditorView;
	readonly take: (text: string) => void;
}

const editors = new WeakMap<Element, Editor>();
const editorOf = (id: string) => {
	const element = document.getElementById(id);
	return element ? editors.get(element) : undefined;
};
const shownAs = (id: string) => {
	const element = document.getElementById(id);
	return element instanceof HTMLTextAreaElement ? element : editorOf(id)?.view;
};

const isInToolbar = () => Boolean(document.activeElement?.closest('[role=toolbar]'));

const attach = (node: HTMLElement, first: typeof Given.Type) => {
	const report = (event: keyof typeof FormattedText.events, detail?: typeof Edit.Type) =>
		node.dispatchEvent(new CustomEvent(event, { detail }));
	const known: Array<{ readonly text: string; readonly doc: Node }> = [];
	const awaited: string[] = [];
	const learn = (text: string) => {
		const doc = open(text).doc;
		if (doc) known.unshift({ text, doc });
		return doc;
	};
	const textOf = (doc: Node) => known.find((each) => each.doc.eq(doc))?.text ?? write(doc);
	let busy = first.busy;
	let current = first.text ?? '';
	let last = '';
	const tell = (text: string | null) => {
		const edit = { text, format: formatOf(view.state) };
		const next = JSON.stringify(edit);
		if (next === last) return;
		last = next;
		report('edited', edit);
	};
	const view: EditorView = new EditorView(
		{ mount: node },
		{
			state: start(learn(current) ?? schema.topNodeType.createAndFill()!, () => {
				report('linked');
				return true;
			}),
			editable: () => !busy,
			transformPastedHTML: wordLists,
			handleDOMEvents: {
				click: (_, event) => {
					event.preventDefault();
					if (event.isTrusted) return;
					const place = view.posAtCoords({ left: event.clientX, top: event.clientY });
					if (place) view.dispatch(caretAt(view.state, place.pos));
				},
				keydown: (_, { key }) => key === 'Escape'
			},
			dispatchTransaction: (tr) => {
				view.updateState(view.state.apply(tr));
				const text = tr.docChanged ? textOf(view.state.doc) : current;
				if (text === current) return tell(null);
				current = text;
				awaited.push(text);
				tell(text);
			}
		}
	);
	const listening = new AbortController();
	node.ownerDocument
		.getElementById(labelOf(node.id))
		?.addEventListener('click', () => node.hidden || view.focus(), { signal: listening.signal });
	const take = (text: string) => {
		const echo = awaited.indexOf(text);
		awaited.splice(0, echo + 1);
		if (echo !== -1 || text === current) return;
		const doc = learn(text);
		if (!doc) return;
		current = text;
		view.dispatch(replaced(view.state, doc));
	};
	editors.set(node, { view, take });
	tell(null);
	return {
		give: (given: typeof Given.Type) => {
			if (given.busy !== busy) {
				busy = given.busy;
				view.setProps({});
			}
			if (given.text !== null) take(given.text);
		},
		end: () => {
			listening.abort();
			view.destroy();
		}
	};
};

const AttachEditor = Mount.make(
	'AttachEditor',
	{ args: Given.fields },
	(node: HTMLElement, first, changes) =>
		Effect.gen(function* () {
			const { give } = yield* Effect.acquireRelease(
				Effect.sync(() => attach(node, first)),
				({ end }) => Effect.sync(end)
			);
			yield* Stream.runForEach(changes, (given) => Effect.sync(() => give(given)));
			return Component.noop;
		})
);

const Act = Command.make(
	'Act',
	{
		args: {
			ref: Renderer.Ref,
			id: Schema.String,
			step: Schema.NullOr(Step),
			stays: Schema.Boolean
		}
	},
	Effect.fnUntraced(function* ({ ref, id, step, stays }) {
		if (typeof document === 'undefined') return;
		const view = editorOf(id)?.view;
		const before = step ? undefined : shownAs(id);
		const place = before && placeIn(before);
		const keepsFocus = stays && (isInToolbar() || (step !== null && view?.hasFocus()));
		if (step && view) commandOf(step)(view.state, view.dispatch, view);
		yield* Renderer.Refs.use((refs) => refs.lookup(ref));
		const shown = shownAs(id);
		if (!shown) return;
		if (!keepsFocus) {
			if (shown instanceof HTMLTextAreaElement) shown.focus({ preventScroll: true });
			else if (!shown.hasFocus()) shown.focus();
		}
		if (!place) return;
		if ('text' in place) editorOf(id)?.take(place.text);
		goTo(place, shown);
	})
);

const Link = Schema.Struct({ address: Schema.String, isWrong: Schema.Boolean });

const EditorMessage = UiSchema.TaggedEnum({
	ChangedProps: {},
	Reported: { text: Schema.NullOr(Schema.String), format: Format },
	Pressed: { step: Step },
	Switched: {},
	TypedMarkdown: { text: Schema.String },
	OpenedStyles: { isOpen: Schema.Boolean },
	PickedStyle: { style: Style },
	OpenedLink: {},
	TypedAddress: { address: Schema.String },
	SavedLink: {},
	RemovedLink: {},
	ClosedLink: { returns: Schema.Boolean }
});

const stillOf = (id: string) => {
	const still = globalThis.document?.getElementById(id);
	const { offsetHeight: height = 0 } = still?.parentElement ?? {};
	return still && { height, focused: document.activeElement === still };
};

const PLAIN: typeof Format.Type = {
	style: 'text',
	strong: false,
	em: false,
	list: null,
	link: null
};

const EditorEvents = UiSchema.TaggedEnum({ Edited: { text: Schema.String } });

const Text = Renderer.ref<HTMLElement>('MarkdownText');

const act = (id: string, step: typeof Step.Type | null, stays = false) =>
	Act.make({ ref: Text, id, step, stays }).pipe(Command.asNoop);

const MARKS = [
	{ value: 'strong', name: 'Bold', icon: BoldIcon, step: Step.Marked({ mark: 'strong' }) },
	{ value: 'em', name: 'Italic', icon: ItalicIcon, step: Step.Marked({ mark: 'em' }) }
] as const;

const LISTS = [
	{ value: 'bulletList', name: 'List', icon: ListIcon, step: Step.Listed({ list: 'bulletList' }) },
	{
		value: 'orderedList',
		name: 'Numbered list',
		icon: ListOrderedIcon,
		step: Step.Listed({ list: 'orderedList' })
	}
] as const;

const STYLES = [
	{ value: 'text', label: 'Text' },
	{ value: 'heading', label: 'Heading' },
	{ value: 'subheading', label: 'Subheading' }
];

const STEPS: Readonly<Record<string, (at: number) => number>> = {
	ArrowLeft: (at) => at - 1,
	ArrowRight: (at) => at + 1,
	Home: () => 0,
	End: () => -1
};

const FocusNextTool = Mount.make('FocusNextTool', {}, (bar: HTMLElement) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listening = new AbortController();
			window.addEventListener(
				'keydown',
				(event) => {
					const tools = [...bar.querySelectorAll<HTMLElement>('button[tabindex]:not(:disabled)')];
					const at = tools.findIndex((tool) => tool === event.target);
					const step = STEPS[event.key];
					const isPlain = !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey);
					if (at < 0 || !step || !isPlain || getComputedStyle(bar).direction === 'rtl') return;
					event.preventDefault();
					event.stopPropagation();
					tools.at(step(at) % tools.length)?.focus();
				},
				{ capture: true, signal: listening.signal }
			);
			return listening;
		}),
		(listening) => Effect.sync(() => listening.abort())
	).pipe(Effect.as(Component.noop))
);

const TOOL =
	'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md text-sm font-medium outline-hidden select-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-muted data-disabled:pointer-events-none data-disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0';

const RULE = 'mx-1.5 h-4 w-px shrink-0 bg-border @max-[440px]:mx-0.5 @max-[350px]:mx-0';

const addressIn = (typed: string) => {
	const address = typed.trim();
	const full = /^[^\s/:@]+@[^\s/:@]+\.[^\s/:@]+$/.test(address)
		? `mailto:${address}`
		: /^[^\s/:]+\.[^\s/:]{2,}(?:[/:?#]|$)/.test(address)
			? `https://${address}`
			: address;
	return isLink(full) ? full : undefined;
};

export const FormattedEditor = Html.component({
	name: 'FormattedEditor',
	props: Schema.Struct({
		id: Schema.String,
		lang: Schema.UndefinedOr(Schema.String),
		text: Schema.String,
		busy: Schema.Boolean,
		autofocus: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String)
	}),
	model: Schema.Struct({
		still: Schema.NullOr(Schema.Struct({ height: Schema.Number, focused: Schema.Boolean })),
		format: Format,
		written: Schema.NullOr(Schema.String),
		foreign: Schema.UndefinedOr(Schema.String),
		isMarkdown: Schema.Boolean,
		isPicking: Schema.Boolean,
		link: Schema.NullOr(Link)
	}),
	message: EditorMessage,
	events: EditorEvents,
	restore: false
}).make({
	init: ({ props }) => ({
		still: stillOf(props.id) ?? null,
		format: PLAIN,
		written: null,
		foreign: open(props.text).foreign,
		isMarkdown: false,
		isPicking: false,
		link: null
	}),
	onPropsChange: () => EditorMessage.ChangedProps(),
	update: {
		ChangedProps: ($) => {
			const { text } = $.props;
			return $.evolve({
				foreign: () => (text === $.model.written ? undefined : open(text).foreign)
			});
		},
		Reported: ($, { text, format }) => {
			const next = $.evolve({
				format: () => format,
				written: (written) => text ?? written,
				still: () => null
			});
			if (text !== null) return next.emit(EditorEvents.Edited({ text }));
			return $.model.still?.focused ? next.run(act($.props.id, null)) : next;
		},
		Pressed: ($, { step }) => $.run(act($.props.id, step, true)),
		Switched: ($) =>
			$.evolve({ isMarkdown: (isMarkdown) => !isMarkdown }).run(act($.props.id, null, true)),
		TypedMarkdown: ($, { text }) =>
			$.evolve({ isMarkdown: () => true }).emit(EditorEvents.Edited({ text })),
		OpenedStyles: ($, { isOpen }) => $.evolve({ isPicking: () => isOpen }),
		PickedStyle: ($, { style }) => $.run(act($.props.id, Step.Styled({ style }))),
		OpenedLink: ($) =>
			$.evolve({ link: () => ({ address: $.model.format.link ?? '', isWrong: false }) }),
		TypedAddress: ($, { address }) => $.evolve({ link: () => ({ address, isWrong: false }) }),
		SavedLink: ($) => {
			const { address: typed = '' } = $.model.link ?? {};
			const address = addressIn(typed);
			return address === undefined
				? $.evolve({ link: () => ({ address: typed, isWrong: true }) })
				: $.evolve({ link: () => null }).run(act($.props.id, Step.Linked({ address })));
		},
		RemovedLink: ($) =>
			$.evolve({ link: () => null }).run(act($.props.id, Step.Linked({ address: null }))),
		ClosedLink: ($, { returns }) => {
			const closed = $.evolve({ link: () => null });
			return returns ? closed.run(act($.props.id, null)) : closed;
		}
	},
	view: (h, { still, format: known, foreign, isMarkdown, isPicking, link }) => {
		const { id, lang, text, busy, autofocus, invalid, describedBy } = h.props;
		const isSource = isMarkdown || foreign !== undefined;
		const isOff = busy || isSource;
		const format = isSource ? PLAIN : known;
		const said = [describedBy, foreign && `${id}-foreign`, `${id}-keys`].filter(Boolean).join(' ');
		const own = {
			lang,
			autofocus: autofocus ? '' : undefined,
			'aria-describedby': said
		};
		const items = [
			{ value: 'style', disabled: isOff, focusableWhenDisabled: busy },
			...[...MARKS, ...LISTS, { value: 'link' }].map(({ value }) => ({
				value,
				disabled: isOff,
				focusableWhenDisabled: busy
			})),
			{ value: 'markdown', disabled: busy || foreign !== undefined }
		];
		return h.div.class('flex min-w-0 flex-col').children(
			h.div
				.class(
					cn(
						BOX,
						'peer grow has-[[role=textbox]:focus,textarea:focus]:border-ring has-[[role=textbox]:focus,textarea:focus]:ring-3 has-[[role=textbox]:focus,textarea:focus]:ring-ring/50',
						invalid &&
							'border-destructive ring-3 ring-destructive/20 has-[[role=textbox]:focus,textarea:focus]:border-destructive has-[[role=textbox]:focus,textarea:focus]:ring-destructive/20 dark:border-destructive/50 dark:ring-destructive/40',
						busy && 'opacity-50'
					)
				)
				.attr('data-slot', 'text-frame')
				.style({ minHeight: still ? `${still.height}px` : undefined })
				.children(
					Toolbar(h, {
						props: { items },
						view: (toolbar) => {
							const tool = (value: string, pressed: boolean) =>
								toolbar
									.button({
										element: h.button
											.class(TOOL)
											.on('mousedown', () => undefined, { preventDefault: 'always' }),
										value
									})
									.attr('aria-pressed', pressed ? 'true' : 'false');
							const step = ({ value, name, icon, step }: (typeof MARKS | typeof LISTS)[number]) =>
								tool(
									value,
									value === 'strong' || value === 'em' ? format[value] : format.list === value
								)
									.attr('title', name)
									.on('click', EditorMessage.Pressed({ step }))
									.children(Icon(h, icon));
							const rule = () => h.span.class(RULE).attr('aria-hidden', 'true');
							return toolbar
								.root(h.div.class(cn(BAR, '@max-[350px]:gap-0')).attr('aria-label', 'Format'))
								.onMount(FocusNextTool())
								.children(
									Select(h, {
										key: 'style',
										props: {
											open: isPicking,
											items: STYLES,
											value: format.style,
											disabled: isOff,
											alignItemWithTrigger: false,
											side: 'bottom',
											sideOffset: 4
										},
										onEmit: {
											RequestedOpen: () => EditorMessage.OpenedStyles({ isOpen: true }),
											RequestedClose: () => EditorMessage.OpenedStyles({ isOpen: false }),
											Picked: ({ value }) =>
												Schema.is(Style)(value)
													? EditorMessage.PickedStyle({ style: value })
													: undefined,
											Settled: () => undefined
										},
										view: (select) =>
											h.div.class('contents').children(
												select
													.trigger(
														toolbar.button({
															element: h.button.class(
																cn(
																	TOOL,
																	'min-w-24 shrink justify-between gap-1 pr-1.5 pl-2 @max-[440px]:min-w-20 @max-[350px]:min-w-18'
																)
															),
															value: 'style'
														})
													)
													.attr('aria-label', 'Paragraph style')
													.children(
														select.value(h.span.class('truncate')),
														Icon(h, ChevronDownIcon, 'text-muted-foreground')
													),
												SelectContent(h, select, STYLES)
											)
									}),
									rule(),
									MARKS.map(step),
									rule(),
									LISTS.map(step),
									rule(),
									Popover(h, {
										key: 'link',
										props: { open: link !== null, sideOffset: 4 },
										onEmit: {
											RequestedOpen: () => EditorMessage.OpenedLink(),
											RequestedClose: ({ reason }) =>
												EditorMessage.ClosedLink({
													returns: reason === 'escape-key' || reason === 'trigger-press'
												}),
											Settled: () => undefined
										},
										view: (popover) =>
											h.div.class('contents').children(
												popover
													.trigger({
														element: tool('link', format.link !== null).attr('title', 'Link')
													})
													.children(Icon(h, LinkIcon)),
												popover.portal(h.div)?.children(
													popover.positioner(h.div).children(
														popover
															.popup(
																h.div.class(
																	'flex w-80 max-w-[calc(100vw-1rem)] flex-col gap-3 rounded-md bg-popover p-3 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden'
																)
															)
															.attr('aria-label', 'Link')
															.children(
																Field(
																	h,
																	{
																		id: `${id}-address`,
																		label: 'Address',
																		error: link?.isWrong
																			? 'Enter a web address, an email address or a path like /rooms.'
																			: undefined
																	},
																	popover.initialFocus(
																		Input(h, {
																			props: { value: link?.address ?? '' },
																			onUpdate: ({ value }) =>
																				EditorMessage.TypedAddress({ address: value })
																		})
																			.attrs({
																				id: `${id}-address`,
																				inputmode: 'url',
																				autocapitalize: 'none',
																				autocomplete: 'off',
																				spellcheck: 'false',
																				placeholder: 'https://',
																				'aria-invalid': link?.isWrong ? 'true' : undefined,
																				'aria-describedby': link?.isWrong
																					? noteOf(`${id}-address`)
																					: undefined
																			})
																			.on(
																				'keydown',
																				({ key }) =>
																					key === 'Enter' ? EditorMessage.SavedLink() : undefined,
																				{ preventDefault: true }
																			)
																	)
																),
																h.div.class('flex justify-end gap-2').children(
																	format.link !== null &&
																		Button(h, {
																			variant: 'outline',
																			size: 'sm',
																			props: { type: 'button' },
																			onPress: EditorMessage.RemovedLink()
																		}).children('Remove link'),
																	Button(h, {
																		variant: 'default',
																		size: 'sm',
																		props: { type: 'button' },
																		onPress: EditorMessage.SavedLink()
																	}).children(format.link === null ? 'Add link' : 'Change link')
																)
															)
													)
												)
											)
									}),
									Toggle(h, {
										element: tool('markdown', isSource)
											.class(cn(TOOL, 'ml-auto px-2 @max-[440px]:px-0'))
											.attr('aria-label', 'Show Markdown'),
										props: { pressed: isSource, disabled: busy || foreign !== undefined },
										onToggle: () => EditorMessage.Switched()
									}).children(
										Icon(h, CodeXmlIcon),
										h.span.class('@max-[440px]:hidden').children('Markdown')
									)
								);
						}
					}),
					foreign !== undefined &&
						h.p
							.class('px-3.5 pt-3 text-sm text-pretty text-muted-foreground')
							.id(`${id}-foreign`)
							.children(
								`This text has ${foreign}, which the editor cannot show, so it stays Markdown.`
							),
					FormattedText(h)
						.key('text')
						.ref(Text)
						.class(cn('formatted block grow whitespace-break-spaces', TEXT))
						.attrs({
							...own,
							id: isSource ? undefined : id,
							hidden: isSource ? '' : undefined,
							role: isSource ? undefined : 'textbox',
							tabindex: '0',
							'aria-multiline': 'true',
							'aria-readonly': busy ? 'true' : undefined,
							'aria-invalid': invalid && !isSource ? 'true' : undefined,
							'aria-labelledby': isSource ? undefined : labelOf(id)
						})
						.on('edited', (edit) => EditorMessage.Reported(edit))
						.on('linked', () => EditorMessage.OpenedLink())
						.onMount(AttachEditor({ text: isSource ? null : text, busy })),
					isSource &&
						Textarea(h, {
							class: cn(
								TEXT,
								'resize-none rounded-none border-0 shadow-none read-only:opacity-100 focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent'
							),
							value: text,
							readonly: busy,
							invalid,
							onUpdate: ({ value }) => EditorMessage.TypedMarkdown({ text: value })
						})
							.key('markdown')
							.attrs({
								...own,
								id
							})
				),
			h.p
				.class(
					'absolute top-full mt-1.75 hidden items-center gap-1 text-xs/5 text-muted-foreground md:peer-has-[[role=textbox]:focus,textarea:focus]:flex [&>kbd]:rounded-sm [&>kbd]:border [&>kbd]:px-1.25 [&>kbd]:font-sans [&>kbd]:leading-4.5 [&>kbd]:font-medium'
				)
				.id(`${id}-keys`)
				.children(
					h.kbd.children('Tab'),
					' leaves the text',
					h.span.class('w-2.5'),
					h.kbd.children('Shift'),
					h.kbd.children('Tab'),
					' goes to the buttons'
				)
		);
	}
});
