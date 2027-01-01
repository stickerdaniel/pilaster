import * as Schema from 'effect/Schema';
import { Command, Mount, Router, UiSchema, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { CircleAlertIcon, CLASHES, cn, Icon, noteOf, UserPenIcon } from '#repo/components/internal';
import { blockLeaving } from '../action/block-leaving.ts';
import { warnBeforeClosing } from '../action/warn-before-closing.ts';
import { draftsOf, entriesOf } from '../pages/entries.ts';
import { AnyRow, labelsOf, valuesOf, type Kit } from '../pages/kit.ts';
import { Cell, CellsMessage, isRefused, Place, To, Told, TypedCells } from './cells.ts';
import { drawerContent } from './drawer-content.ts';
import { editorKeys, FocusValue, isUnfinished, type Pressed } from './editor-keys.ts';
import { baseOf, filledWith, inputAt, storedDraft, textIn, unusedText } from './filled.ts';
import { NoteBox, noteText, PlainNote } from './note.ts';
import { ForgetKeys } from './typed-ahead.ts';

export const EditorProps = Schema.Struct({
	person: Schema.String,
	row: AnyRow,
	field: Schema.String,
	cell: Schema.NullOr(Cell),
	place: Place,
	box: Schema.String,
	leaves: Schema.optionalKey(Schema.Boolean),
	drawer: Schema.NullOr(
		Schema.Struct({ about: Schema.String, locked: Schema.NullOr(Schema.String) })
	)
});
export type EditorProps = typeof EditorProps.Type;

const EditorModel = Schema.Struct({
	row: AnyRow,
	base: Schema.String,
	draft: Schema.String,
	label: Schema.String,
	told: Schema.NullOr(Told),
	picks: Schema.Boolean,
	picked: Schema.Boolean,
	typed: Schema.Boolean,
	done: Schema.Boolean
});
type EditorModel = typeof EditorModel.Type;

const PressedKey = {
	to: To,
	how: Schema.Literals(['key', 'leave']),
	bad: Schema.Boolean,
	searched: Schema.Boolean
};

const EditorMessage = UiSchema.TaggedEnum({
	Typed: { draft: Schema.String, label: Schema.String },
	TypedAhead: { to: Schema.NullOr(To) },
	StartedToPick: {},
	Pressed: PressedKey,
	Dropped: {},
	StoppedLeaving: { attempt: Router.Attempt },
	Settled: { cell: Cell },
	SavedOther: { cell: Cell },
	DroppedOther: { turn: Schema.Int },
	ClickedForm: {}
});
type EditorMessage = typeof EditorMessage.Type;

const EditorEvents = UiSchema.TaggedEnum({ Closed: { to: To }, OpenedForm: {} });

const PICKED: readonly string[] = ['choice', 'relation'];

const LEFT: Pressed = { to: 'away', how: 'leave', bad: false, searched: false };
const SAVE: Pressed = { ...LEFT, to: 'stay', how: 'key' };

const toldIn = ({ told, draft }: EditorModel, cell: Cell | null) =>
	told ?? (cell && isRefused(cell) && cell.draft === draft ? cell.told : null);

const TICKS =
	'[&_label:has([data-slot=checkbox])]:h-9 [&_label:has([data-slot=checkbox])]:w-full [&_label:has([data-slot=checkbox])]:rounded-md [&_label:has([data-slot=checkbox])]:border [&_label:has([data-slot=checkbox])]:border-ring [&_label:has([data-slot=checkbox])]:bg-background [&_label:has([data-slot=checkbox])]:px-[7px] [&_label:has([data-slot=checkbox])]:font-normal [&_label:has([data-slot=checkbox])]:ring-3 [&_label:has([data-slot=checkbox])]:ring-ring/50 [&_[data-slot=checkbox]]:ring-0!';
const PICKS =
	'[&_[data-slot$=trigger][data-popup-open]]:border-ring [&_[data-slot$=trigger][data-popup-open]]:ring-3 [&_[data-slot$=trigger][data-popup-open]]:ring-ring/50';

const AT_END =
	'[&_[data-slot=input]]:text-right [&_[type=number]]:[appearance:textfield] [&_input::-webkit-inner-spin-button]:appearance-none';

const valueOf = (
	kit: Kit,
	h: Html.H<EditorMessage>,
	model: EditorModel,
	{ row, field, cell, box, drawer }: EditorProps
) => {
	const id = `${box}-value`;
	const input = inputAt(kit, field);
	const unused = cell ? null : unusedText(kit, row, field);
	const told = toldIn(model, cell);
	const atEnd = drawer === null && kit.field(field).align === 'end';
	const entries = kit.update ? entriesOf(kit, kit.update, row.record) : [];
	const drawn =
		unused === null &&
		input?.input(h, {
			id,
			form: box,
			drafts: { ...draftsOf(entries, row), [field]: model.draft },
			record: valuesOf(row.record),
			label: model.label,
			bare: true,
			opens: drawer === null,
			side: drawer ? 'top' : undefined,
			invalid: told !== null && told.theirs === null,
			...(told && { help: kit.field(field).title }),
			onChange: (draft, label = '') => EditorMessage.Typed({ draft, label })
		});
	const value = h.div
		.class(
			cn(
				'relative [&_[data-slot=input]]:bg-background [&_[data-slot=input]]:tabular-nums',
				PICKS,
				atEnd && AT_END,
				inputAt(kit, field)?.kind === 'boolean' && TICKS,
				told &&
					(atEnd
						? '[&_[data-slot=input]]:pl-8'
						: '[&_[data-slot$=trigger]]:pr-8 [&_[data-slot=input]]:pr-8'),
				told?.theirs && CLASHES
			)
		)
		.attr('data-cell-value', '')
		.children(
			drawn,
			told &&
				Icon(
					h,
					told.theirs ? UserPenIcon : CircleAlertIcon,
					cn(
						'pointer-events-none absolute top-2.5 size-4',
						atEnd ? 'left-2' : 'right-2',
						told.theirs ? 'text-warning-text' : 'text-destructive-text'
					)
				)
		);
	const note = told && {
		told,
		mine: input?.textOf(model.draft, model.label) || 'empty',
		stored: textIn(kit, row, field),
		typing: true,
		on: {
			theirs: EditorMessage.Dropped(),
			mine: EditorMessage.Pressed(SAVE),
			form: EditorMessage.ClickedForm()
		}
	};
	return { value, note, unused, noteId: noteOf(id) };
};

const unusedValue = <Msg>(h: Html.H<Msg>, text: string) =>
	h.p
		.class(
			'flex h-9 items-center rounded-md border border-ring bg-background px-[7px] text-muted-foreground ring-3 ring-ring/50 outline-hidden'
		)
		.attrs({ 'data-cell-value': '', 'data-cell-note': '', tabindex: '-1' })
		.children(
			h.span.attr('aria-hidden', 'true').children('-'),
			h.span.class('sr-only').children(text)
		);

export const cellEditorOf = (kit: Kit) => {
	const { resourceName } = kit.resource;
	type Step = Component.Update<EditorModel, EditorMessage, typeof EditorEvents.Type, EditorProps>;

	const isPicked = (field: string) => {
		const { kind = '', nullable, madeOnSave } = inputAt(kit, field) ?? {};
		return PICKED.includes(kind) || (kind === 'boolean' && (nullable || madeOnSave) === true);
	};

	const close = ($: Step, model: EditorModel, to: To) =>
		$.set({ ...model, done: true }).emit(EditorEvents.Closed({ to }));

	const commit = ($: Step, model: EditorModel, { to, how, bad, searched }: Pressed) => {
		const { person, row: newest, field, cell, place } = $.props;
		const { draft, label, picked, done } = model;
		const resting = { ...model, picks: false, picked: false };
		if (done || (how === 'key' && searched && !picked)) return $.set(resting);
		const refused = cell && isRefused(cell) ? cell : null;
		const isSame = !bad && draft === (cell?.draft ?? model.base);
		if (isSame && (!refused || how === 'leave')) return close($, model, to);
		if (!bad && (!cell || refused) && draft === storedDraft(kit, newest, field)) {
			const closed = close($, model, to);
			return refused
				? closed.send(TypedCells, CellsMessage.Dropped({ turn: refused.turn }))
				: closed;
		}
		const { row, meanwhile } = baseOf(kit, model.row, field, newest);
		const invalid = inputAt(kit, field)?.invalid ?? '';
		const told = bad
			? { reason: invalid, elsewhere: false, theirs: null }
			: (meanwhile ?? filledWith(kit, person, { row, field, draft }).problem());
		if (told && how === 'key')
			return $.set({ ...resting, row, told }).run(ForgetKeys.make().pipe(Command.asNoop));
		const name = kit.titleOf(newest, person);
		const typed = { resource: resourceName, id: row.record.id, field, name, draft, label };
		return close($, model, to).send(
			TypedCells,
			CellsMessage.Typed({ cell: { ...typed, row, place, told } })
		);
	};

	return Html.component({
		name: `${resourceName}Cell`,
		props: EditorProps,
		model: EditorModel,
		message: EditorMessage,
		events: EditorEvents,
		reads: { cells: { provider: TypedCells, optional: true } },
		restore: false
	}).make({
		init: ({ props: { row: newest, field, cell } }) => {
			const row = cell?.row ?? newest;
			const base = storedDraft(kit, row, field);
			return {
				row,
				base,
				draft: cell?.draft ?? base,
				label: cell?.label ?? labelsOf(row)[field] ?? '',
				told: null,
				picks: false,
				picked: false,
				typed: false,
				done: false
			};
		},
		onPropsChange: ({ leaves, cell }, previous) => {
			if (leaves && !previous.leaves) return EditorMessage.Pressed(LEFT);
			return cell && cell.stands !== previous.cell?.stands
				? EditorMessage.Settled({ cell })
				: undefined;
		},
		update: {
			Typed: ($, { draft, label }) => {
				const next = { ...$.model, draft, label, told: null, picked: true, typed: true };
				return isPicked($.props.field) && !next.picks && !$.props.drawer
					? commit($, next, { ...LEFT, to: 'stay' })
					: next;
			},
			TypedAhead: ($, { to }) =>
				to === null
					? $.model
					: commit($, $.model, {
							...(to === 'away' ? LEFT : SAVE),
							to,
							bad: isUnfinished($.props.box)
						}),
			Settled: ($, { cell }) => {
				const { draft } = $.model;
				if (cell.stands === 'saved') return { ...$.model, row: cell.row, base: cell.draft };
				return isRefused(cell) && cell.draft === draft ? { ...$.model, row: cell.row } : $.model;
			},
			StartedToPick: ($) => $.evolve({ picks: () => true, picked: () => false }),
			Pressed: ($, pressed) => commit($, $.model, pressed),
			Dropped: ($) => {
				const { cell } = $.props;
				if ($.model.done) return $.model;
				const closed = close($, $.model, 'stay');
				return cell && isRefused(cell)
					? closed.send(TypedCells, CellsMessage.Dropped({ turn: cell.turn }))
					: closed;
			},
			StoppedLeaving: ($, { attempt }) =>
				commit($, $.model, { ...LEFT, bad: isUnfinished($.props.box) }).run(
					Router.Retry.make({ attempt }).pipe(Command.asNoop)
				),
			SavedOther: ($, { cell }) =>
				$.send(TypedCells, CellsMessage.Typed({ cell: { ...cell, told: null } })),
			DroppedOther: ($, { turn }) => $.send(TypedCells, CellsMessage.Dropped({ turn })),
			ClickedForm: ($) => close($, $.model, 'away').emit(EditorEvents.OpenedForm())
		},
		subscriptions: ({ model: { draft, base, done }, props: { drawer, box } }) => {
			const isTyped = !done && draft !== base;
			return [
				!done &&
					editorKeys<EditorMessage>(box, drawer !== null, {
						pressed: EditorMessage.Pressed,
						picks: EditorMessage.StartedToPick,
						drops: EditorMessage.Dropped
					}),
				isTyped && blockLeaving((attempt) => EditorMessage.StoppedLeaving({ attempt })),
				isTyped && warnBeforeClosing
			];
		},
		view: (h, model) => {
			const { row, field, box, person, drawer } = h.props;
			const { value, note, unused, noteId } = valueOf(kit, h, model, h.props);
			const [title, name] = [kit.field(field).title, kit.titleOf(row, person)];
			const group = h.div
				.id(box)
				.attrs({
					role: 'group',
					'aria-label': `${title} of ${name}`,
					'data-typed': model.typed ? '' : undefined
				})
				.onMount(FocusValue().pipe(Mount.map(EditorMessage.TypedAhead)));
			if (!drawer)
				return group
					.class(
						kit.field(field).align ? '-mr-2' : '-ml-2',
						'-my-0.5 w-[calc(100%+0.5rem)] [&_[data-slot=combobox-content]]:min-w-64 [&_[data-slot=select-content]]:min-w-50 [&_[data-slot=input]]:px-[7px] [&_[data-slot$=trigger]]:pl-[7px]'
					)
					.children(
						unused === null ? value : unusedValue(h, unused),
						unused !== null && PlainNote(h, { anchor: box, text: unused }),
						note && NoteBox(h, { ...note, id: noteId, anchor: box })
					);
			return group.class('flex min-h-0 flex-col').children(
				drawerContent(h, {
					kit,
					title,
					name,
					about: drawer.about,
					locked: drawer.locked ?? unused,
					stored: textIn(kit, row, field),
					value,
					note: note && h.div.id(noteId).children(noteText(h, note)),
					others: (h.reads.cells?.all ?? []).filter(
						(cell) =>
							isRefused(cell) &&
							cell.resource === resourceName &&
							(cell.id !== row.record.id || cell.field !== field)
					),
					on: {
						go: (to) => EditorMessage.Pressed({ ...LEFT, to }),
						next: EditorMessage.Pressed({ ...SAVE, to: 'below' }),
						close: EditorMessage.Pressed(LEFT),
						theirs: ({ turn }) => EditorMessage.DroppedOther({ turn }),
						mine: (cell) => EditorMessage.SavedOther({ cell })
					}
				})
			);
		}
	});
};
