import * as ByteSize from 'effect/ByteSize';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, UiSchema } from 'effect/ui';
import { BrowserHost, Html } from 'effect/ui/html';
import {
	Button,
	Field,
	FileDrop,
	FileRow,
	FileRowsHeader,
	Icon,
	Textarea,
	type ChosenFiles,
	type FileState,
	type IconData
} from '#repo/components/internal';
import { EllipsisVerticalIcon } from '../../../packages/components/src/shadcn/icon.ts';
import { sendFile, typeOf } from '../../../packages/ui/src/files/upload.ts';
import '../src/app.css';

const { matches: isDark } = window.matchMedia('(prefers-color-scheme: dark)');
document.documentElement.classList.toggle('dark', isDark);
await Promise.allSettled([document.fonts.load('1em Geist')]);

const PICTURES = ['image/jpeg', 'image/png', 'image/webp'];
const PDF = ['application/pdf'];
const LARGEST = ByteSize.megabytes(50);

const GripIcon: IconData = [9, 15].flatMap((cx) =>
	[5, 12, 19].map((cy) => ['circle', { cx: String(cx), cy: String(cy), r: '1' }] as const)
);

const mug = async (name: string, wall: string, table: string, body: string) => {
	const canvas = new OffscreenCanvas(480, 480);
	const pen = canvas.getContext('2d');
	if (!pen) throw new Error('This browser draws no picture.');
	pen.fillStyle = wall;
	pen.fillRect(0, 0, 480, 480);
	pen.fillStyle = table;
	pen.fillRect(0, 340, 480, 140);
	pen.lineWidth = 22;
	pen.strokeStyle = '#2b4c7e';
	pen.beginPath();
	pen.arc(330, 250, 52, 0, Math.PI * 2);
	pen.stroke();
	pen.fillStyle = body;
	pen.fillRect(130, 150, 200, 215);
	pen.fillStyle = '#2b4c7e';
	pen.fillRect(120, 135, 220, 24);
	return new File([await canvas.convertToBlob({ type: 'image/jpeg' })], name, {
		type: 'image/jpeg'
	});
};
const [front, above, fire, pencils, shelf, picnic, logo] = await Promise.all([
	mug('mug-front.jpg', '#c9d8e2', '#aebfca', '#fbfaf6'),
	mug('mug-from-above.jpg', '#d9b88f', '#c9a578', '#5c3a26'),
	mug('mug-by-the-fire.jpg', '#33475c', '#454436', '#ffffff'),
	mug('mug-with-pencils.jpg', '#efe9df', '#dcc7ac', '#f4f2ed'),
	mug('mug-on-shelf.jpg', '#d9e1de', '#b39c86', '#ffffff'),
	mug('mug-at-the-picnic.jpg', '#cad8b9', '#d99a94', '#f5f1ea'),
	mug('mug-old-logo.jpg', '#e6e6e6', '#d4d4d4', '#ffffff')
]);
const stored = URL.createObjectURL(front);

const Item = Schema.Struct({
	id: Schema.String,
	file: Schema.instanceOf(File),
	state: Schema.Literals(['Waiting', 'Sending', 'Failed', 'Refused', 'There', 'Removed']),
	sent: Schema.Number,
	secondsLeft: Schema.UndefinedOr(Schema.Number),
	reason: Schema.String,
	text: Schema.String
});
type Item = typeof Item.Type;
const FieldId = Schema.Literals(['gallery', 'manual', 'papers']);
type FieldId = typeof FieldId.Type;

const Message = UiSchema.TaggedEnum({
	Chose: {
		field: FieldId,
		files: Schema.Array(Schema.instanceOf(File)),
		refused: Schema.Array(Schema.Struct({ file: Schema.instanceOf(File), reason: Schema.String }))
	},
	Moved: { id: Schema.String, sent: Schema.Number, secondsLeft: Schema.UndefinedOr(Schema.Number) },
	Arrived: { id: Schema.String },
	Failed: { id: Schema.String, reason: Schema.String },
	Retried: { id: Schema.String },
	Removed: { id: Schema.String },
	Undid: { id: Schema.String },
	Typed: { id: Schema.String, text: Schema.String },
	Pressed: {}
});

const Send = Command.make(
	'Send',
	{ args: { id: Schema.String, file: Schema.instanceOf(File) }, stream: true, group: ['id'] },
	({ id, file }) =>
		sendFile(
			file,
			Effect.promise(async () => {
				const asked = await fetch(
					`/allow?${new URLSearchParams({ name: file.name, type: typeOf(file), size: String(file.size) })}`
				);
				return {
					address: await asked.text(),
					headers: { 'content-type': typeOf(file), 'if-none-match': '*' }
				};
			})
		).pipe(
			Stream.map((sent) => Message.Moved({ id, ...sent })),
			Stream.concat(Stream.make(Message.Arrived({ id }))),
			Stream.catch(({ message }) => Stream.make(Message.Failed({ id, reason: message })))
		)
);

const Fields = Schema.Struct({
	gallery: Schema.Array(Item),
	manual: Schema.Array(Item),
	papers: Schema.Array(Item)
});
type Fields = typeof Fields.Type;

const NEW = { sent: 0, secondsLeft: undefined, reason: '', text: '' };
const changed = (fields: Fields, id: string, change: (item: Item) => readonly Item[]): Fields => ({
	gallery: fields.gallery.flatMap((item) => (item.id === id ? change(item) : [item])),
	manual: fields.manual.flatMap((item) => (item.id === id ? change(item) : [item])),
	papers: fields.papers.flatMap((item) => (item.id === id ? change(item) : [item]))
});
const counted = (items: readonly Item[]) =>
	items.filter(({ state }) => state !== 'Refused' && state !== 'Removed').length;

const Uploads = Html.component({
	name: 'Uploads',
	model: Schema.Struct({ fields: Fields }),
	message: Message,
	restore: false
}).make({
	init: () => ({ fields: { gallery: [], manual: [], papers: [] } }),
	update: {
		Chose: ($, { field, files, refused }) => {
			const added = files.map((file): Item => ({
				...NEW,
				id: crypto.randomUUID(),
				file,
				state: 'Waiting'
			}));
			const others = refused.map(({ file, reason }): Item => ({
				...NEW,
				id: crypto.randomUUID(),
				file,
				state: 'Refused',
				reason
			}));
			const before = field === 'manual' && added.length > 0 ? [] : $.model.fields[field];
			return $.evolve({
				fields: (fields) => ({ ...fields, [field]: [...before, ...added, ...others] })
			}).run(...added.map(({ id, file }) => Send.make({ id, file })));
		},
		Moved: ($, { id, sent, secondsLeft }) =>
			$.evolve({
				fields: (fields) =>
					changed(fields, id, (item) => [{ ...item, state: 'Sending', sent, secondsLeft }])
			}),
		Arrived: ($, { id }) =>
			$.evolve({
				fields: (fields) => changed(fields, id, (item) => [{ ...item, state: 'There' }])
			}),
		Failed: ($, { id, reason }) =>
			$.evolve({
				fields: (fields) => changed(fields, id, (item) => [{ ...item, state: 'Failed', reason }])
			}),
		Retried: ($, { id }) => {
			const item = Object.values($.model.fields)
				.flat()
				.find((each) => each.id === id);
			return $.evolve({
				fields: (fields) => changed(fields, id, (item) => [{ ...item, ...NEW, state: 'Waiting' }])
			}).run(...(item ? [Send.make({ id, file: item.file })] : []));
		},
		Removed: ($, { id }) =>
			$.evolve({
				fields: (fields) =>
					changed(fields, id, (item) =>
						item.state === 'There' ? [{ ...item, state: 'Removed' }] : []
					)
			}).run(Command.interrupt(Send, { id })),
		Undid: ($, { id }) =>
			$.evolve({
				fields: (fields) => changed(fields, id, (item) => [{ ...item, state: 'There' }])
			}),
		Typed: ($, { id, text }) =>
			$.evolve({ fields: (fields) => changed(fields, id, (item) => [{ ...item, text }]) }),
		Pressed: ($) => $.model
	},
	view: (h, { fields }) => {
		const stateOf = ({
			id,
			state,
			sent,
			secondsLeft,
			reason
		}: Item): FileState<typeof Message.Type> => {
			if (state === 'Sending') return { _tag: state, sent, secondsLeft };
			if (state === 'Failed')
				return { _tag: state, sent, reason, onRetry: Message.Retried({ id }) };
			if (state === 'Refused') return { _tag: state, reason };
			if (state === 'Removed') return { _tag: state, onUndo: Message.Undid({ id }) };
			return { _tag: state };
		};
		const grip = h.span
			.class('grid h-10 place-content-center text-muted-foreground')
			.children(Icon(h, GripIcon, 'size-4'));
		const words = (id: string, name: string, value: string) =>
			Textarea(h, {
				class: 'min-h-9',
				value,
				readonly: false,
				invalid: false,
				onUpdate: ({ value }) => Message.Typed({ id, text: value })
			}).attrs({
				rows: '1',
				'aria-label': `Description of ${name}`,
				placeholder: 'Describe the picture'
			});
		const menu = (name: string) =>
			Button(h, {
				variant: 'ghost',
				size: 'icon-sm',
				class: 'max-md:size-10',
				onPress: Message.Pressed()
			})
				.attr('aria-label', `Actions for ${name}`)
				.children(Icon(h, EllipsisVerticalIcon));
		const rowOf = (item: Item, look: 'gallery' | 'single' | 'document') =>
			FileRow(h, {
				look,
				name: item.file.name,
				type: item.file.type,
				size: item.file.size,
				state: stateOf(item),
				picture: { file: item.file },
				...(look === 'gallery'
					? {
							handle: item.state !== 'Refused' && item.state !== 'Removed' && grip,
							description: words(item.id, item.file.name, item.text)
						}
					: {}),
				onDownload: Message.Pressed(),
				onRemove: Message.Removed({ id: item.id })
			}).key(item.id);
		const onChoose = (field: FieldId) => (chosen: ChosenFiles) =>
			Message.Chose({ field, ...chosen });

		const live = h.section
			.attr('aria-label', 'Upload')
			.class('flex flex-col gap-6')
			.children(
				Field(
					h,
					{
						id: 'gallery',
						label: 'Gallery',
						isGroup: true,
						read: `${counted(fields.gallery)} of 12`
					},
					FileDrop(h, {
						id: 'gallery',
						noun: 'pictures',
						invites: 'Drop to add it to the gallery',
						accept: PICTURES,
						maxSize: LARGEST,
						most: 12,
						count: counted(fields.gallery),
						rows:
							fields.gallery.length === 0
								? undefined
								: () => [
										FileRowsHeader(h, { title: 'Picture', beside: 'Description' }),
										h.ul.children(fields.gallery.map((item) => rowOf(item, 'gallery')))
									],
						onChoose: onChoose('gallery')
					})
				),
				Field(
					h,
					{ id: 'manual', label: 'Manual', isGroup: true, optional: true },
					FileDrop(h, {
						id: 'manual',
						noun: 'document',
						accept: PDF,
						maxSize: LARGEST,
						count: counted(fields.manual),
						rows:
							fields.manual.length === 0
								? undefined
								: () => [h.ul.children(fields.manual.map((item) => rowOf(item, 'document')))],
						onChoose: onChoose('manual')
					})
				),
				Field(
					h,
					{ id: 'papers', label: 'Papers', isGroup: true, optional: true },
					FileDrop(h, {
						id: 'papers',
						noun: 'files',
						most: Infinity,
						foot: 'below',
						count: counted(fields.papers),
						rows:
							fields.papers.length === 0
								? undefined
								: () => [h.ul.children(fields.papers.map((item) => rowOf(item, 'document')))],
						onChoose: onChoose('papers')
					})
				)
			);

		const MB = 1_000_000;
		const Pressed = Message.Pressed();
		const shown = (
			file: File,
			size: number,
			state: FileState<typeof Message.Type>,
			text: string | undefined,
			about = '2400 x 2400'
		) =>
			FileRow(h, {
				look: 'gallery',
				name: file.name,
				type: file.type,
				size,
				about,
				state,
				picture: { file },
				handle: state._tag !== 'Refused' && state._tag !== 'Removed' && grip,
				description: text === undefined ? undefined : words(file.name, file.name, text),
				actions: [menu(file.name)],
				onRemove: state._tag === 'There' ? undefined : Pressed
			}).key(file.name);
		const paper = (name: string, size: number, state: FileState<typeof Message.Type>) =>
			FileRow(h, {
				look: 'document',
				name,
				type: 'application/pdf',
				size,
				state,
				onDownload: Pressed,
				onRemove: Pressed
			}).key(name);
		const ignored = () => Pressed;

		const states = h.section
			.attr('aria-label', 'States')
			.class('flex flex-col gap-6')
			.children(
				Field(
					h,
					{ id: 'main', label: 'Main picture', isGroup: true, optional: true },
					FileDrop(h, {
						id: 'main',
						noun: 'picture',
						accept: PICTURES,
						maxSize: ByteSize.megabytes(50),
						count: 1,
						rows: ({ trigger }) => [
							h.ul.children(
								FileRow(h, {
									look: 'single',
									name: front.name,
									type: front.type,
									size: 2.4 * MB,
									about: '2400 x 2400',
									state: { _tag: 'There' },
									picture: { src: stored },
									description: words('main', front.name, 'White enamel mug with a blue rim'),
									actions: [
										trigger(Button(h, { variant: 'outline', size: 'sm' }))
											.key('replace')
											.class('@max-xl:hidden')
											.children('Replace'),
										menu(front.name)
									]
								})
							)
						],
						onChoose: ignored
					})
				),
				Field(
					h,
					{ id: 'pictures', label: 'Gallery', isGroup: true, optional: true, read: '8 of 12' },
					FileDrop(h, {
						id: 'pictures',
						noun: 'pictures',
						accept: PICTURES,
						maxSize: ByteSize.megabytes(50),
						most: 12,
						count: 8,
						rows: () => [
							FileRowsHeader(h, { title: 'Picture', beside: 'Description' }),
							h.ul.children(
								shown(
									above,
									1.9 * MB,
									{ _tag: 'There' },
									'The mug from above, filled with coffee',
									'First, 2400 x 2400'
								),
								shown(fire, 3.1 * MB, { _tag: 'There' }, ''),
								shown(
									pencils,
									40 * MB,
									{ _tag: 'Sending', sent: 8 * MB, secondsLeft: 62 },
									'The mug as a pencil holder on a desk'
								),
								shown(shelf, 9.2 * MB, { _tag: 'Waiting' }, 'The mug on a shelf beside a plant'),
								shown(
									picnic,
									12 * MB,
									{
										_tag: 'Failed',
										sent: 5.4 * MB,
										reason: 'The connection was lost.',
										onRetry: Pressed
									},
									''
								),
								shown(
									new File([], 'mug-studio.png', { type: 'image/png' }),
									62 * MB,
									{ _tag: 'Refused', reason: 'It has 62 MB, the limit is 50 MB.' },
									undefined
								),
								shown(logo, 1.2 * MB, { _tag: 'Removed', onUndo: Pressed }, undefined)
							)
						],
						onChoose: ignored
					})
				),
				Field(
					h,
					{ id: 'documents', label: 'Documents', isGroup: true, optional: true },
					FileDrop(h, {
						id: 'documents',
						noun: 'documents',
						accept: PDF,
						maxSize: ByteSize.megabytes(50),
						most: Infinity,
						foot: 'below',
						count: 6,
						rows: () => [
							h.ul.children(
								paper('care-instructions.pdf', 240_000, { _tag: 'There' }),
								paper('size-chart.pdf', 3.6 * MB, { _tag: 'Sending', sent: 3.6 * MB }),
								paper('food-safety-certificate.pdf', 1.1 * MB, { _tag: 'Waiting' }),
								paper('warranty.pdf', 2 * MB, {
									_tag: 'Failed',
									sent: MB,
									reason: 'The connection was lost.',
									onRetry: Pressed
								}),
								paper('catalogue.pdf', 62 * MB, {
									_tag: 'Refused',
									reason: 'It has 62 MB, the limit is 50 MB.'
								}),
								paper('old-prices.pdf', 90_000, { _tag: 'Removed', onUndo: Pressed })
							)
						],
						onChoose: ignored
					})
				),
				...(
					[
						['empty-main', 'Main picture', 'picture', PICTURES, 1],
						['empty-gallery', 'Gallery', 'pictures', PICTURES, 12],
						['empty-documents', 'Documents', 'documents', PDF, Infinity]
					] as const
				).map(([id, label, noun, accept, most]) =>
					Field(
						h,
						{ id, label, isGroup: true, optional: true },
						FileDrop(h, {
							id,
							noun,
							accept,
							most,
							maxSize: ByteSize.megabytes(50),
							...(id === 'empty-gallery' ? { invites: 'Drop to add it to the gallery' } : {}),
							onChoose: ignored
						})
					).key(id)
				)
			);
		return h.main
			.class('mx-auto flex max-w-3xl flex-col gap-6 p-4')
			.children(location.search === '?states' ? states : live);
	}
});

const LeaveMessage = UiSchema.TaggedEnum({ Left: {} });

const App = Html.component({
	name: 'App',
	model: Schema.Struct({ left: Schema.Boolean }),
	message: LeaveMessage,
	restore: false
}).make({
	init: () => ({ left: false }),
	update: { Left: () => ({ left: true }) },
	view: (h, { left }) =>
		h.div.children(
			left ? h.main.class('p-4').children('Another page') : Uploads(h, {}),
			location.search !== '?states' &&
				Button(h, { variant: 'outline', size: 'default', onPress: LeaveMessage.Left() }).children(
					'Leave the page'
				)
		)
});

BrowserHost.mount(App, {}, document.getElementById('app') ?? document.body).pipe(
	Layer.launch,
	Effect.runFork
);
