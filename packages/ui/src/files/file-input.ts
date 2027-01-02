import * as ByteSize from 'effect/ByteSize';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Renderer, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	CropIcon,
	Field,
	FileDrop,
	FileRow,
	Icon,
	type FileState,
	type Clash
} from '#repo/components/internal';
import { fileIn, type StoredFile } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import { isInPage, isLost } from '../focus.ts';
import type { Kit } from '../pages/kit.ts';
import {
	Answer,
	Asked,
	askFor,
	askForParts,
	Cuts,
	cutsOf,
	cutText,
	endsAsking
} from './ask-for-parts.ts';
import { draftFor, heldIn, pathFor } from './form-uploads.ts';
import { openFile, saveFile } from './open-file.ts';
import { pictureOf } from './picture.ts';
import { Cut, MayStart, Shot, UploadState, type Starts, type Uploads } from './uploads.ts';

export const UploadShown = Schema.Struct({
	id: Schema.String,
	file: Schema.instanceOf(File),
	cut: Cut,
	instead: Schema.UndefinedOr(Schema.String),
	state: UploadState
});

const Props = Schema.Struct({
	id: Schema.String,
	form: Schema.String,
	accept: Schema.Array(Schema.String),
	most: Schema.Number,
	cuts: Cuts,
	path: Schema.String,
	draft: Schema.String,
	before: Schema.String,
	upload: Schema.NullOr(UploadShown),
	record: Schema.NullOr(Schema.String),
	picture: Schema.Boolean,
	busy: Schema.Boolean,
	autofocus: Schema.Boolean
});
type Props = typeof Props.Type;

const Refused = Schema.Struct({ file: Schema.instanceOf(File), reason: Schema.String });
const Chosen = Schema.Array(Schema.instanceOf(File));

const Message = UiSchema.TaggedEnum({
	ChangedProps: { fresh: Schema.Boolean, anew: Schema.Boolean },
	Chose: { files: Chosen, refused: Schema.Array(Refused) },
	Reopened: {},
	Cut: Answer.fields,
	Made: { id: Schema.String, shot: Shot },
	Left: {},
	Undid: {},
	Retried: {},
	Dismissed: { at: Schema.Int },
	Opened: {},
	Answered: { failure: Schema.String }
});

const Events = UiSchema.TaggedEnum({
	Changed: { draft: Schema.String, upload: MayStart },
	Retried: { id: Schema.String }
});

const asksFor = (draft: string, asks: boolean) => Events.Changed({ draft, upload: { asks } });

const Input = Html.ref('FileInput', 'div');

const NewUpload = Command.make('NewUpload', {}, () =>
	Effect.sync(() => SecureRandom.uuidV4Unsafe())
);

const uploadOf = (shot: Shot) =>
	NewUpload.make().pipe(Command.map((id) => Message.Made({ id, shot })));

const FocusFile = Command.make('FocusFile', { args: { ref: Renderer.Ref } }, ({ ref }) =>
	Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
		Effect.map(Option.filter(isInPage)),
		Effect.map((found) => {
			if (Option.isNone(found) || !isLost()) return;
			const [row] = found.value.querySelectorAll('[data-slot=file-row]');
			const within = [...(row ?? found.value).querySelectorAll<HTMLElement>('button')];
			(row ? within.at(-1) : within[0])?.focus();
		})
	)
);

export const nounOf = (accept: readonly string[]) =>
	accept.length > 0 && accept.every((type) => type.startsWith('image/')) ? 'picture' : 'file';

const fileInputOf = (kit: Kit) => {
	const Picture = pictureOf(kit);
	return Html.component({
		name: 'FileInput',
		props: Props,
		model: Schema.Struct({
			taken: Schema.String,
			refused: Schema.Array(Refused),
			asked: Asked,
			failure: Schema.String,
			acts: Schema.Boolean,
			opens: Schema.Int
		}),
		message: Message,
		events: Events,
		restore: false
	}).make({
		init: () => ({ taken: '', refused: [], asked: null, failure: '', acts: false, opens: 0 }),
		onPropsChange: (props, previous) =>
			Message.ChangedProps({
				fresh: props.form !== previous.form || props.before !== previous.before,
				anew: props.form !== previous.form
			}),
		update: {
			ChangedProps: ($, { fresh, anew }) => {
				const { model } = $;
				const next = $.set({
					...model,
					...(fresh && { taken: '', failure: '' }),
					...(anew && { refused: [], asked: null }),
					acts: false
				});
				return model.acts ? next.run(FocusFile.make({ ref: Input }).pipe(Command.asNoop)) : next;
			},
			Chose: ($, { files: [file], refused }) => {
				const next = $.evolve({
					refused: () => refused,
					failure: () => '',
					asked: (asked) => (file && $.props.cuts ? askFor(asked, [file]) : asked)
				});
				if (!file) return next;
				return $.props.cuts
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
					refused: unfit,
					over
				} = answer;
				const next = $.evolve({
					refused: (refused) => [...refused, ...unfit],
					asked: (asked) => (over ? null : asked)
				});
				const settled = endsAsking(answer) ? next.emit(asksFor($.props.draft, false)) : next;
				return shot ? settled.run(uploadOf(shot)) : settled;
			},
			Made: ($, { id, shot }) => {
				const { file } = shot;
				const { draft, before, upload, path } = $.props;
				const isThere = upload === null || upload.state._tag === 'There';
				const instead = draft === before ? undefined : draft;
				return $.evolve({ acts: () => true, taken: () => '', opens: () => 0 }).emit(
					Events.Changed({
						draft: draftFor(id, file),
						upload: { ...shot, id, path, instead: isThere ? instead : upload.instead }
					})
				);
			},
			Left: ($) => {
				const { draft, before, upload } = $.props;
				const isThere = upload === null || upload.state._tag === 'There';
				return $.evolve({
					acts: () => true,
					failure: () => '',
					opens: () => 0,
					taken: (taken) => (isThere ? draft : taken)
				}).emit(
					Events.Changed({ draft: isThere ? '' : (upload.instead ?? before), upload: undefined })
				);
			},
			Undid: ($) =>
				$.evolve({ acts: () => true }).emit(
					Events.Changed({ draft: $.model.taken || $.props.before, upload: undefined })
				),
			Retried: ($) => {
				const next = $.evolve({ acts: () => true });
				return $.props.upload ? next.emit(Events.Retried({ id: $.props.upload.id })) : next;
			},
			Dismissed: ($, { at }) =>
				$.evolve({ refused: (refused) => refused.toSpliced(at, 1) }).run(
					FocusFile.make({ ref: Input }).pipe(Command.asNoop)
				),
			Opened: ($) => $.evolve({ failure: () => '', opens: (opens) => opens + 1 }),
			Answered: ($, { failure }) => $.evolve({ failure: () => failure, opens: () => 0 })
		},
		subscriptions: ({ props: { draft, record, picture }, model: { opens } }) => {
			const file = heldIn(draft);
			return [
				opens > 0 &&
					file &&
					record !== null &&
					Subscription.make('open', opens, () =>
						Stream.map(
							Stream.fromEffect((picture ? saveFile : openFile)(kit, record, file)),
							(failure) => Message.Answered({ failure })
						)
					)
			];
		},
		view: (h, { taken, refused, asked, failure }) => {
			const { id, accept, most, cuts, draft, before, upload, record, picture, busy, autofocus } =
				h.props;
			const shape = cuts?.shape;
			const file = heldIn(draft);
			const removed = file ? undefined : heldIn(taken || before);
			const shown = file ?? removed;
			const noun = nounOf(accept);
			type State = FileState<typeof Message.Type>;
			const stateOf = (): State => {
				if (!file)
					return {
						_tag: 'Removed',
						onUndo: Message.Undid(),
						text: before === '' ? 'Removed' : 'Removed on save'
					};
				if (!upload) return { _tag: 'There' };
				return upload.state._tag === 'Failed'
					? { ...upload.state, onRetry: Message.Retried() }
					: upload.state;
			};
			const state = shown && stateOf();
			const isSaved =
				picture && record !== null && shown?.key === heldIn(before)?.key && shown !== undefined;
			const look = (held: Pick<StoredFile, 'type'>) =>
				held.type.startsWith('image/') ? 'single' : 'document';
			const said =
				!file || !upload
					? ''
					: upload.state._tag === 'There'
						? `${file.name} is uploaded.`
						: upload.state._tag === 'Failed'
							? ''
							: `Uploading ${file.name}.`;
			const cut = file && upload?.cut && cuts;
			const changePart = (own: string) =>
				Button(h, {
					variant: 'outline',
					size: 'sm',
					class: own,
					props: { type: 'button', disabled: busy },
					onPress: Message.Reopened()
				})
					.key('part')
					.attr('aria-label', `Change part: ${file?.name}`)
					.children(Icon(h, CropIcon), 'Change part');
			return h.div
				.ref(Input)
				.class('flex min-w-0 flex-col gap-3')
				.children(
					FileDrop(h, {
						id,
						noun,
						invites: file ? 'Drop to replace it' : 'Drop to add it',
						accept,
						maxSize: ByteSize.bytes(most),
						count: shown ? 1 : 0,
						disabled: busy,
						autofocus,
						also: cut && changePart('h-10 basis-full'),
						rows:
							shown || refused.length > 0
								? ({ trigger }) => [
										h.ul.children(
											shown &&
												state &&
												FileRow(h, {
													look: look(shown),
													name: shown.name,
													type: shown.type,
													size: shown.size,
													state,
													about: cut ? cutText(cut) : undefined,
													shape,
													picture: file && upload ? { file: upload.file } : undefined,
													tile:
														isSaved &&
														Picture(h, {
															key: shown.key,
															props: { record, file: shown, look: 'part', ...(shape && { shape }) }
														}),
													disabled: busy,
													actions: [
														cut && changePart('max-md:hidden'),
														trigger(
															Button(h, {
																variant: 'outline',
																size: 'sm',
																props: { disabled: busy }
															})
														)
															.key('replace')
															.class('max-md:hidden')
															.attr('aria-label', `Replace ${shown.name}`)
															.attr('aria-describedby', `${id}-takes`)
															.children('Replace')
													],
													onDownload:
														record !== null && draft === before ? Message.Opened() : undefined,
													onRemove: Message.Left()
												}).key('file'),
											refused.map(({ file, reason }, at) =>
												FileRow(h, {
													look: 'document',
													name: file.name,
													type: file.type,
													size: file.size,
													state: { _tag: 'Refused', reason },
													onRemove: Message.Dismissed({ at })
												}).key(`refused ${at}`)
											)
										)
									]
								: undefined,
						onChoose: ({ files, refused }) => Message.Chose({ files, refused })
					}),
					askForParts(h, asked, { cuts, most }, Message.Cut),
					failure !== '' &&
						h.p.class('text-sm text-destructive').attr('role', 'alert').children(failure),
					h.p.class('sr-only').attr('role', 'status').children(said)
				);
		}
	});
};

export interface FileAsked<Msg> {
	readonly id: string;
	readonly form: string;
	readonly field: AnyBoundField;
	readonly at: string;
	readonly draft: string | undefined;
	readonly before: string | undefined;
	readonly uploads: Uploads;
	readonly record: string | null;
	readonly optional: boolean;
	readonly busy: boolean;
	readonly autofocus?: boolean;
	readonly help?: string | undefined;
	readonly clips?: boolean | undefined;
	readonly reserved?: readonly string[] | undefined;
	readonly error?: string | undefined;
	readonly repeats?: boolean;
	readonly clash?: Clash<Msg> | undefined;
	readonly onChange: (draft: string, label?: string, upload?: Starts) => Msg;
	readonly onMoved: (id: string, state: UploadState) => Msg;
}

export const uploadIn = (uploads: Uploads, draft: string) => {
	const key = heldIn(draft)?.key;
	if (key === undefined) return null;
	const found = Object.entries(uploads).find(
		([id, { state }]) => id === key || (state._tag === 'There' && state.key === key)
	);
	if (!found) return null;
	const [id, { file, cut, instead, state }] = found;
	return { id, file, cut, instead, state };
};

export const drawFileOf = memoize((kit: Kit) => {
	const FileInput = fileInputOf(kit);
	return <Msg>(
		h: Html.H<Msg>,
		{
			id,
			form,
			field,
			at,
			draft = '',
			before = '',
			uploads,
			record,
			busy,
			autofocus = false,
			onChange,
			onMoved,
			...notes
		}: FileAsked<Msg>
	) => {
		const setup = fileIn(field.schema);
		const { accept = [], most = 0 } = setup ?? {};
		const props: Props = {
			id,
			form,
			accept,
			most,
			cuts: cutsOf(setup),
			path: pathFor(kit, at, field),
			draft,
			before,
			upload: uploadIn(uploads, draft),
			record,
			picture: field.as === 'picture',
			busy,
			autofocus
		};
		return Field(
			h,
			{ ...notes, id, label: field.title, isGroup: true },
			FileInput(h, {
				key: id,
				props,
				onEmit: {
					Changed: ({ draft, upload }) => onChange(draft, '', upload),
					Retried: ({ id }) => onMoved(id, { _tag: 'Waiting' })
				}
			})
		);
	};
});
