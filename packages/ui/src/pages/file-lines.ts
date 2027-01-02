import * as ByteSize from 'effect/ByteSize';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { Command, Renderer, Subscription, UiSchema, type View } from 'effect/ui';
import { Html, HtmlFiles } from 'effect/ui/html';
import {
	Badge,
	Button,
	ChevronDownIcon,
	ChevronUpIcon,
	cn,
	DropdownMenu,
	FileDrop,
	FileRow,
	FileRowsHeader,
	Icon,
	labelOf,
	sortedFiles,
	type FileState,
	UNFOLDED
} from '#repo/components/internal';
import { fileIn } from '#repo/core/internal';
import type { AnyBoundField, ReadChoices } from '#repo/fields/internal';
import {
	Answer,
	Asked,
	askFor,
	askForParts,
	Cuts,
	cutsOf,
	cutText,
	endsAsking
} from '../files/ask-for-parts.ts';
import { nounOf, uploadIn, UploadShown } from '../files/file-input.ts';
import { draftFor, heldIn, pathFor } from '../files/form-uploads.ts';
import { openFile, saveFile } from '../files/open-file.ts';
import { FullView, fullViewOf, pictureOf } from '../files/picture.ts';
import { MayStart, Shot, type AsksSource, type Starts, type Uploads } from '../files/uploads.ts';
import { moveFocus, unlessLeft } from '../focus.ts';
import { isLine, ownProblemsIn, type Entry } from './entries.ts';
import { capital, type Kit } from './kit.ts';
import type { PartDrafts, PartRow } from './part-drafts.ts';

type Content<Msg> = View.Content<Msg, ReadChoices | AsksSource>;
type Input<Msg, R = never> = View.Input<Msg, ReadChoices | AsksSource | R>;

const Files = Schema.Array(Schema.instanceOf(File));
const Refused = Schema.Array(
	Schema.Struct({ file: Schema.instanceOf(File), reason: Schema.String })
);

const Limits = {
	accept: Schema.Array(Schema.String),
	size: Schema.Number,
	cuts: Cuts,
	path: Schema.String
};

const newId = Effect.sync(() => SecureRandom.uuidV4Unsafe());
const NewIds = Command.make('NewIds', { args: { count: Schema.Int } }, ({ count }) =>
	Effect.replicateEffect(newId, count)
);

const FrameMessage = UiSchema.TaggedEnum({
	ChangedForm: {},
	Chose: { files: Files, refused: Refused },
	Cut: Answer.fields,
	Made: { ids: Schema.Array(Schema.String), shots: Schema.Array(Shot) },
	Dismissed: { at: Schema.Int }
});
const FrameEvents = UiSchema.TaggedEnum({ Added: { uploads: MayStart } });

const uploadsOf = (shots: readonly Shot[]) =>
	NewIds.make({ count: shots.length }).pipe(
		Command.map((ids) => FrameMessage.Made({ ids, shots }))
	);

const Frame = Html.ref('FileFrame', 'div');

const FocusFrame = Command.make('FocusFrame', { args: { ref: Renderer.Ref } }, ({ ref }) =>
	unlessLeft(ref, (frame) => {
		const buttons = [
			...frame.querySelectorAll<HTMLElement>('[data-state=refused] button'),
			...[...frame.querySelectorAll<HTMLElement>('button')].slice(-2)
		];
		moveFocus(buttons.find((button) => button.offsetParent !== null));
	})
);

const FileFrame = Html.component({
	name: 'FileFrame',
	props: Schema.Struct({
		...Limits,
		id: Schema.String,
		form: Schema.String,
		title: Schema.String,
		named: Schema.Boolean,
		invalid: Schema.Boolean,
		read: Schema.String,
		one: Schema.String,
		other: Schema.String,
		beside: Schema.String,
		most: Schema.Number,
		count: Schema.Int,
		rows: Schema.Int,
		busy: Schema.Boolean,
		autofocus: Schema.Boolean
	}),
	model: Schema.Struct({ refused: Refused, asked: Asked }),
	message: FrameMessage,
	events: FrameEvents,
	slots: ['rows'],
	restore: false
}).make({
	init: () => ({ refused: [], asked: null }),
	onPropsChange: ({ form }, previous) =>
		form === previous.form ? undefined : FrameMessage.ChangedForm(),
	update: {
		ChangedForm: ($) => $.set({ refused: [], asked: null }),
		Chose: ($, { files, refused }) => {
			const { cuts } = $.props;
			const next = $.evolve({
				refused: () => refused,
				asked: (asked) => (cuts && files.length > 0 ? askFor(asked, files) : asked)
			});
			if (files.length === 0) return next;
			return cuts
				? next.emit(FrameEvents.Added({ uploads: { asks: true } }))
				: next.run(uploadsOf(files.map((file) => ({ file, cut: undefined }))));
		},
		Cut: ($, answer) => {
			const { shots, refused: unfit, over } = answer;
			const next = $.evolve({
				refused: (refused) => [...refused, ...unfit],
				asked: (asked) => (over ? null : asked)
			});
			const settled = endsAsking(answer)
				? next.emit(FrameEvents.Added({ uploads: { asks: false } }))
				: next;
			return shots.length > 0 ? settled.run(uploadsOf(shots)) : settled;
		},
		Made: ($, { ids, shots }) => {
			const { path } = $.props;
			const uploads = shots.flatMap((shot, at) => {
				const id = ids[at];
				return id === undefined ? [] : [{ ...shot, id, path, instead: undefined }];
			});
			return $.emit(FrameEvents.Added({ uploads }));
		},
		Dismissed: ($, { at }) =>
			$.evolve({ refused: (refused) => refused.toSpliced(at, 1) }).run(
				FocusFrame.make({ ref: Frame }).pipe(Command.asNoop)
			)
	},
	view: (h, { refused, asked }) => {
		const { id, title, named, invalid, read, one, other, beside, accept, size, cuts, most } =
			h.props;
		const { count, rows, busy, autofocus } = h.props;
		return h.div
			.ref(Frame)
			.class('flex min-w-0 flex-col gap-3')
			.children(
				h.div.class(named ? 'flex items-baseline justify-between gap-3' : 'sr-only').children(
					h.span
						.id(labelOf(id))
						.class(cn('text-sm leading-snug font-medium', invalid && 'text-destructive'))
						.children(title),
					named &&
						h.span.class('shrink-0 text-xs text-muted-foreground tabular-nums').children(read)
				),
				FileDrop(h, {
					id,
					noun: other,
					invites: 'Drop to add them',
					accept,
					maxSize: ByteSize.bytes(size),
					most,
					count,
					disabled: busy,
					autofocus,
					rows:
						rows + refused.length > 0
							? () => [
									FileRowsHeader(h, { title: capital(one), beside, shape: cuts?.shape }),
									h.div.class('contents').children(h.slots.rows),
									refused.length > 0 &&
										h.ul.class(rows > 0 ? 'border-t' : '').children(
											refused.map(({ file, reason }, at) =>
												FileRow(h, {
													look: 'gallery',
													name: file.name,
													type: file.type,
													size: file.size,
													state: { _tag: 'Refused', reason },
													shape: cuts?.shape,
													onRemove: FrameMessage.Dismissed({ at })
												}).key(`refused ${at}`)
											)
										)
								]
							: undefined,
					onChoose: ({ files, refused }) => FrameMessage.Chose({ files, refused })
				}),
				askForParts(h, asked, { cuts, most: size }, FrameMessage.Cut)
			);
	}
});

const LineMessage = UiSchema.TaggedEnum({
	Picked: { what: Schema.String },
	Chose: { files: Files },
	Reopened: {},
	Cut: Answer.fields,
	Made: { id: Schema.String, shot: Shot },
	Left: {},
	Retried: {},
	Answered: { failure: Schema.String },
	Closed: {},
	Missed: {},
	Settled: {}
});
const LineEvents = UiSchema.TaggedEnum({
	Did: { what: Schema.String },
	Changed: { draft: Schema.String, upload: MayStart },
	Retried: { id: Schema.String }
});

const asksFor = (draft: string, asks: boolean) => LineEvents.Changed({ draft, upload: { asks } });

const fileLineOf = (kit: Kit) => {
	const Picture = pictureOf(kit);
	const fullView = fullViewOf(kit);
	return Html.component({
		name: 'FileLine',
		props: Schema.Struct({
			...Limits,
			id: Schema.String,
			noun: Schema.String,
			number: Schema.Int,
			draft: Schema.String,
			before: Schema.String,
			upload: Schema.NullOr(UploadShown),
			record: Schema.NullOr(Schema.String),
			picture: Schema.Boolean,
			held: Schema.Boolean,
			described: Schema.Boolean,
			removed: Schema.Boolean,
			last: Schema.Boolean,
			full: Schema.Boolean,
			busy: Schema.Boolean
		}),
		model: Schema.Struct({
			view: FullView,
			saves: Schema.Int,
			asked: Asked,
			failure: Schema.String
		}),
		message: LineMessage,
		events: LineEvents,
		slots: ['handle', 'description'],
		restore: false
	}).make({
		init: () => ({ view: 'None', saves: 0, asked: null, failure: '' }),
		update: {
			Picked: ($, { what }) => {
				const { accept } = $.props;
				if (what === 'view') return $.evolve({ view: () => 'Open' });
				if (what === 'save') return $.evolve({ failure: () => '', saves: (saves) => saves + 1 });
				if (what === 'replace')
					return $.run(HtmlFiles.pick(({ files }) => LineMessage.Chose({ files }), { accept }));
				return $.emit(LineEvents.Did({ what }));
			},
			Chose: ($, { files: chosen }) => {
				const { accept, size, cuts, busy } = $.props;
				if (busy) return $.model;
				const { files, refused } = sortedFiles(chosen, { accept, maxSize: ByteSize.bytes(size) });
				const [file] = files;
				const [wrong] = refused;
				const next = $.evolve({
					failure: () => failureOf(wrong),
					asked: (asked) => (file && cuts ? askFor(asked, [file]) : asked)
				});
				if (!file) return next;
				return cuts
					? next.emit(asksFor($.props.draft, true))
					: next.run(uploadOf({ file, cut: undefined }));
			},
			Reopened: ($) => {
				const { upload, draft } = $.props;
				const cut = upload?.cut;
				return cut
					? $.evolve({ asked: (asked) => askFor(asked, [cut.whole], cut) }).emit(
							asksFor(draft, true)
						)
					: $.model;
			},
			Cut: ($, answer) => {
				const {
					shots: [shot],
					refused: [wrong],
					over
				} = answer;
				const next = $.evolve({
					failure: (failure) => (wrong ? failureOf(wrong) : failure),
					asked: (asked) => (over ? null : asked)
				});
				const settled = endsAsking(answer) ? next.emit(asksFor($.props.draft, false)) : next;
				return shot ? settled.run(uploadOf(shot)) : settled;
			},
			Made: ($, { id, shot }) => {
				const { draft, before, path } = $.props;
				const instead = draft === before ? undefined : draft;
				return $.emit(
					LineEvents.Changed({
						draft: draftFor(id, shot.file),
						upload: { ...shot, id, path, instead }
					})
				);
			},
			Left: ($) => {
				const { before, held, upload } = $.props;
				const draft = upload?.instead ?? before;
				return $.emit(
					draft === '' && !held
						? LineEvents.Did({ what: 'drop' })
						: LineEvents.Changed({ draft, upload: undefined })
				);
			},
			Retried: ($) =>
				$.props.upload ? $.emit(LineEvents.Retried({ id: $.props.upload.id })) : $.model,
			Answered: ($, { failure }) => $.evolve({ failure: () => failure, saves: () => 0 }),
			Closed: ($) => $.evolve({ view: () => 'Closing' }),
			Missed: ($) => $.evolve({ view: () => 'Missed' }),
			Settled: ($) => $.evolve({ view: () => 'None' })
		},
		subscriptions: ({ props: { draft, record, picture }, model: { saves } }) => {
			const file = heldIn(draft);
			return [
				saves > 0 &&
					file &&
					record !== null &&
					Subscription.make('save', saves, () =>
						Stream.map(
							Stream.fromEffect((picture ? saveFile : openFile)(kit, record, file)),
							(failure) => LineMessage.Answered({ failure })
						)
					)
			];
		},
		view: (h, { view, asked, failure }) => {
			const { id, noun, number, accept, size, cuts, draft, before, upload, record, picture } =
				h.props;
			const shape = cuts?.shape;
			const cut = !h.props.removed && upload?.cut && cuts;
			const { held, removed, last, full, busy } = h.props;
			const file = heldIn(draft);
			const isPicture = nounOf(accept) === 'picture';
			const isSaved = record !== null && file !== undefined && file.key === heldIn(before)?.key;
			const what = `${noun} ${number}`;
			const stateOf = (): FileState<typeof LineMessage.Type> => {
				const text = held ? 'Removed on save' : 'Removed';
				if (removed)
					return {
						_tag: 'Removed',
						onUndo: LineMessage.Picked({ what: 'restore' }),
						text: full ? `${text}, the list is full` : text
					};
				if (!upload) return { _tag: 'There' };
				return upload.state._tag === 'Failed'
					? { ...upload.state, onRetry: LineMessage.Retried() }
					: upload.state;
			};
			const state = stateOf();
			const item = (value: string, label: string) => ({
				value,
				label,
				danger: value === 'remove'
			});
			const groups = [
				[
					isSaved && picture && item('view', 'Open in full size'),
					isSaved && item('save', isPicture ? 'Download original' : 'Download'),
					!busy && item('replace', file ? 'Replace' : `Choose a ${nounOf(accept)}`)
				],
				[
					!busy && number > 1 && item('first', isPicture ? 'Make it first' : 'Move to the top'),
					!busy && number > 1 && item('up', 'Move up'),
					!busy && !last && item('down', 'Move down')
				],
				[!busy && item('remove', 'Remove')]
			];
			const items = groups.flatMap((group, at) => {
				const [head, ...others] = group.flatMap((offered) => offered || []);
				return head ? [at > 0 ? { ...head, apart: true } : head, ...others] : [];
			});
			return h.div
				.id(id)
				.class(
					'rounded-[inherit] outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset'
				)
				.attrs({ role: 'group', tabindex: '-1', 'aria-label': removed ? undefined : capital(what) })
				.on('dragstart', () => undefined, { preventDefault: 'always' })
				.children(
					FileRow(h, {
						as: 'div',
						look: 'gallery',
						name: file?.name ?? `No ${nounOf(accept)}`,
						type: file?.type ?? accept[0] ?? '',
						size: file?.size,
						state,
						about: [isPicture && number === 1 && file && 'First', cut && cutText(cut)]
							.filter(Boolean)
							.join(', '),
						shape,
						picture: upload ? { file: upload.file } : undefined,
						tile:
							isSaved &&
							picture &&
							Picture(h, {
								key: file.key,
								props: { record, file, look: 'part', ...(shape && { shape }) }
							}),
						handle: h.slots.handle,
						description: h.props.described && h.slots.description,
						disabled: busy || (removed && full),
						actions: [
							items.length > 0 &&
								h.span
									.key('menu')
									.class('contents max-md:[&_button]:size-10')
									.attr('data-at', 'menu')
									.children(
										DropdownMenu(h, {
											props: {
												label: `Actions for ${what}`,
												variant: 'ghost',
												size: 'icon-sm',
												items
											},
											onEmit: {
												Opened: () => undefined,
												Picked: ({ value }) => LineMessage.Picked({ what: value })
											}
										})
									)
						],
						onCut: cut ? LineMessage.Reopened() : undefined,
						onRemove: state._tag === 'There' ? undefined : LineMessage.Left()
					}),
					askForParts(h, asked, { cuts, most: size }, LineMessage.Cut),
					failure !== '' &&
						h.p.class('px-3 pb-3 text-sm text-destructive').attr('role', 'alert').children(failure),
					isSaved &&
						fullView(
							h,
							view,
							{ record, file },
							{
								closed: LineMessage.Closed(),
								settled: LineMessage.Settled(),
								missed: LineMessage.Missed()
							}
						)
				);
		}
	});
};

const newIdFor = Command.make('NewId', {}, () => newId).make();
const uploadOf = (shot: Shot) => newIdFor.pipe(Command.map((id) => LineMessage.Made({ id, shot })));
const failureOf = (wrong: (typeof Refused.Type)[number] | undefined) =>
	wrong ? `${wrong.file.name}: ${wrong.reason}` : '';

export interface FilesAsked<Msg> {
	readonly id: string;
	readonly form: string;
	readonly named: boolean;
	readonly title: string;
	readonly invalid: boolean;
	readonly count: number;
	readonly rows: number;
	readonly busy: boolean;
	readonly autofocus: boolean;
	readonly onAdded: (rows: readonly PartRow[], uploads: Starts | undefined) => Msg;
}

export interface FileLineAsked<Msg> {
	readonly id: string;
	readonly body: string;
	readonly row: PartRow;
	readonly held: PartRow | undefined;
	readonly number: number;
	readonly last: boolean;
	readonly full: boolean;
	readonly open: boolean;
	readonly problems: number;
	readonly busy: boolean;
	readonly uploads: Uploads;
	readonly record: string | null;
	readonly handle: Input<Msg>;
	readonly inputOf: (entry: Entry, isInRow: boolean) => Content<Msg>;
	readonly onDid: (what: string) => Msg;
	readonly onChange: (input: string, draft: string, upload: Starts | undefined) => Msg;
	readonly onRetried: (id: string) => Msg;
}

export const severalFilesOf = (kit: Kit) => {
	const FileLine = fileLineOf(kit);
	return ({ parts, most = Infinity }: AnyBoundField, { field, inner, noun }: PartDrafts) => {
		const [file, ...more] = inner.filter(({ field }) => field.kind === 'file');
		if (!file || file.field.id !== parts?.title || more.length > 0) return undefined;
		const others = inner.filter((entry) => entry !== file);
		const empty = Object.fromEntries(inner.map(({ field }) => [field.id, field.empty]));
		if (ownProblemsIn(others, empty).length > 0) return undefined;
		const { id: input, schema, as } = file.field;
		const setup = fileIn(schema);
		const { accept = [], most: size = 0 } = setup ?? {};
		const limits = {
			accept,
			size,
			cuts: cutsOf(setup),
			path: pathFor(kit, `${field.id}.${input}`, file.field)
		};
		const fitsInRow = ({ field }: Entry) =>
			field.kind === 'text' && field.size !== 'wide' && !field.language && !isLine(field);
		const description = others.find(fitsInRow);
		const folded = others.filter((entry) => entry !== description);
		const readOf = (count: number) => (most === Infinity ? `${count}` : `${count} of ${most}`);
		return {
			input,
			folded,
			readOf,
			frame: <Msg>(
				h: Html.H<Msg>,
				{ count, onAdded, ...asked }: FilesAsked<Msg>,
				rows: Input<Msg, Scope.Scope>
			) =>
				FileFrame(h, {
					key: 'files',
					props: {
						...limits,
						...asked,
						...noun,
						count,
						most,
						read: readOf(count),
						beside: description?.field.title ?? ''
					},
					onEmit: {
						Added: ({ uploads }) =>
							onAdded(
								[uploads ?? []].flat().flatMap((each) =>
									'asks' in each
										? []
										: [
												{
													id: each.id,
													drafts: { ...empty, [input]: draftFor(each.id, each.file) }
												}
											]
								),
								uploads
							)
					},
					slots: { rows: [h.div.class('contents').children(rows)] }
				}),
			line: <Msg>(
				h: Html.H<Msg>,
				{
					body,
					row,
					held,
					open,
					problems,
					uploads,
					handle,
					inputOf,
					onDid,
					onChange,
					onRetried,
					...asked
				}: FileLineAsked<Msg>
			) => {
				const draft = row.drafts[input] ?? '';
				const what = `${noun.one} ${asked.number}`;
				const refused = problems > 0 && `${problems} ${problems === 1 ? 'problem' : 'problems'}`;
				return FileLine(h, {
					key: row.id,
					props: {
						...limits,
						...asked,
						noun: noun.one,
						draft,
						before: held?.drafts[input] ?? '',
						upload: uploadIn(uploads, draft),
						picture: as === 'picture',
						held: held !== undefined,
						described: others.length > 0,
						removed: row.removed === true
					},
					onEmit: {
						Did: ({ what }) => onDid(what),
						Changed: ({ draft, upload }) => onChange(input, draft, upload),
						Retried: ({ id }) => onRetried(id)
					},
					slots: {
						handle: [h.span.class('contents').children(handle)],
						description: [
							h.div.class('flex items-start gap-1').children(
								h.div
									.class('flex min-w-0 flex-1 flex-col gap-2')
									.children(description && inputOf(description, true)),
								folded.length > 0 &&
									Button(h, {
										variant: 'ghost',
										size: refused ? 'default' : 'icon',
										class: cn(
											'text-muted-foreground max-md:h-10',
											UNFOLDED.ghost,
											refused ? 'px-1.5' : 'max-md:w-10'
										),
										props: { type: 'button' },
										onPress: onDid('toggle')
									})
										.attrs({
											'data-at': 'line',
											'aria-label': `Details of ${what}${refused ? `, ${refused}` : ''}`,
											'aria-expanded': open ? 'true' : 'false',
											'aria-controls': open ? body : undefined
										})
										.children(
											refused && Badge(h, { variant: 'destructive' }).children(refused),
											Icon(h, open ? ChevronUpIcon : ChevronDownIcon)
										)
							)
						]
					}
				});
			}
		};
	};
};
export type SeveralFiles = ReturnType<typeof severalFilesOf>;
export type FileLines = NonNullable<ReturnType<SeveralFiles>>;
