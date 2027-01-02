import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Command, Renderer, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	clashChoices,
	cn,
	Field,
	Icon,
	Input,
	labelOf,
	MarkedClash,
	PlusIcon,
	XIcon
} from '#repo/components/internal';
import { mistakesIn } from './entries.ts';
import { draftOfTyped, typedIn } from './entry-draft.ts';
import { controlOf, LOCKED, LockedInput } from './parts.ts';
import type { Entered } from './type.ts';

const Row = Schema.Struct({ id: Schema.Int, key: Schema.String, value: Schema.String });
type Row = typeof Row.Type;

const Part = Schema.Literals(['key', 'value']);
type Part = typeof Part.Type;

const RowsMessage = UiSchema.TaggedEnum({
	ChangedProps: {},
	Typed: { id: Schema.Int, part: Part, text: Schema.String },
	Added: {},
	Removed: { id: Schema.Int },
	TookTheirs: { key: Schema.String, value: Schema.NullOr(Schema.String) },
	KeptMine: { key: Schema.String }
});

const RowsEvents = UiSchema.TaggedEnum({
	Changed: { draft: Schema.String },
	Kept: { key: Schema.String }
});

const RowsModel = Schema.Struct({
	rows: Schema.Array(Row),
	next: Schema.Int,
	sent: Schema.String
});
type RowsModel = typeof RowsModel.Type;

const ADD = '[data-add]';
const inputIn = (row: Row | undefined, part: Part = 'key') =>
	row ? `[data-row="${row.id}"] [data-part=${part}]` : ADD;

const FocusIn = Command.make(
	'FocusIn',
	{ args: { ref: Renderer.Ref, selector: Schema.String } },
	({ ref, selector }) =>
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map((found) => {
				if (typeof HTMLElement === 'undefined') return;
				const box = Option.getOrUndefined(found);
				if (!(box instanceof HTMLElement)) return;
				(box.querySelector<HTMLElement>(selector) ?? box.querySelector<HTMLElement>(ADD))?.focus();
			})
		)
);

const Rows = Html.ref('EntryRows', 'div');
const focus = (selector: string) => FocusIn.make({ ref: Rows, selector }).pipe(Command.asNoop);

const draftOf = (rows: readonly Row[]) => draftOfTyped(rows.map(({ key, value }) => [key, value]));

const isOf =
	(key: string) =>
	(row: Row): boolean =>
		row.key.trim() === key;

const rowsFrom = (draft: string, former: RowsModel): RowsModel => {
	const typed = typedIn(draft);
	const rows = typed.map(([key, value], index) => {
		const isFirst = typed.findIndex(([other]) => other === key) === index;
		const kept = isFirst ? former.rows.find(isOf(key)) : undefined;
		return { id: kept?.id ?? former.next + index, key, value };
	});
	return { rows, next: former.next + typed.length, sent: draft };
};

const GRID =
	'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.25rem] items-start gap-x-2 gap-y-2 md:gap-x-3';

const EntryRows = Html.component({
	name: 'EntryRows',
	props: Schema.Struct({
		id: Schema.String,
		title: Schema.String,
		draft: Schema.String,
		most: Schema.UndefinedOr(Schema.Int),
		locked: Schema.Boolean,
		busy: Schema.Boolean,
		autofocus: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		told: Schema.Array(
			Schema.Struct({
				key: Schema.String,
				text: Schema.String,
				clash: Schema.UndefinedOr(
					Schema.Struct({ by: Schema.String, value: Schema.NullOr(Schema.String) })
				)
			})
		)
	}),
	model: RowsModel,
	message: RowsMessage,
	events: RowsEvents,
	restore: false
}).make({
	init: ({ props: { draft } }) => rowsFrom(draft, { rows: [], next: 1, sent: '' }),
	onPropsChange: () => RowsMessage.ChangedProps(),
	update: {
		ChangedProps: ($) =>
			$.props.draft === $.model.sent ? $.model : rowsFrom($.props.draft, $.model),
		Typed: ($, { id, part, text }) => {
			const rows = $.model.rows.map((row) => (row.id === id ? { ...row, [part]: text } : row));
			const draft = draftOf(rows);
			return $.set({ ...$.model, rows, sent: draft }).emit(RowsEvents.Changed({ draft }));
		},
		Added: ($) => {
			const { rows, next } = $.model;
			const row = { id: next, key: '', value: '' };
			return $.set({ ...$.model, rows: [...rows, row], next: next + 1 }).run(focus(inputIn(row)));
		},
		Removed: ($, { id }) => {
			const at = $.model.rows.findIndex((row) => row.id === id);
			const rows = $.model.rows.filter((row) => row.id !== id);
			const draft = draftOf(rows);
			const next = $.set({ ...$.model, rows, sent: draft });
			const told = draft === $.model.sent ? next : next.emit(RowsEvents.Changed({ draft }));
			return told.run(focus(inputIn(rows[at] ?? rows[at - 1])));
		},
		TookTheirs: ($, { key, value }) => {
			const { rows, next } = $.model;
			const at = rows.findIndex(isOf(key));
			const row = { id: rows[at]?.id ?? next, key, value: value ?? '' };
			const others = rows.filter((other) => other.id !== row.id);
			const taken = value === null ? others : at < 0 ? [...rows, row] : rows.with(at, row);
			const draft = draftOf(taken);
			return $.set({ rows: taken, next: next + 1, sent: draft })
				.emit(RowsEvents.Changed({ draft }))
				.run(focus(value === null ? inputIn(others[at] ?? others[at - 1]) : inputIn(row, 'value')));
		},
		KeptMine: ($, { key }) => {
			const { rows } = $.model;
			const row = rows.find(isOf(key));
			return $.set($.model)
				.emit(RowsEvents.Kept({ key }))
				.run(focus(row ? inputIn(row, 'value') : inputIn(rows[0])));
		}
	},
	view: (h, { rows }) => {
		const { id, title, most, locked, busy, autofocus, invalid, describedBy, told } = h.props;
		const mistakes = invalid
			? mistakesIn(rows.map(({ key, value }): [string, string] => [key, value]))
			: [];
		const notesOf = (row: Row, index: number) => {
			const { key, value } = mistakes[index] ?? {};
			const note = told.find((each) => isOf(each.key)(row));
			const clash = value === undefined && note?.clash ? note : undefined;
			const wrong = value ?? (clash ? undefined : note?.text);
			return { clash, key, value: wrong, text: [key, wrong].filter(Boolean).join(' ') };
		};
		const wrong = rows.findIndex((row, index) => {
			const { clash, text } = notesOf(row, index);
			return clash !== undefined || text !== '';
		});
		const first = rows[Math.max(wrong, 0)];
		const start = first && wrong >= 0 && !notesOf(first, wrong).key ? 'value' : 'key';
		const isFull = most !== undefined && rows.length >= most;
		const clashNote = (
			{ key, text, clash }: (typeof told)[number],
			mine: string | null,
			id?: string
		) =>
			clash &&
			MarkedClash(
				h,
				{
					by: clash.by,
					text,
					choices: busy
						? []
						: clashChoices(
								{ theirs: clash.value, mine },
								'Keep',
								{
									theirs: RowsMessage.TookTheirs({ key, value: clash.value }),
									mine: RowsMessage.KeptMine({ key })
								},
								key
							)
				},
				{ id, tells: true }
			);
		const elsewhere = told.filter(({ key }) => !rows.some(isOf(key)));
		const attrsOf = (row: Row, part: Part, note: string | undefined, isClash: boolean) => ({
			...(row === first &&
				part === start && { id, autofocus: autofocus ? ('' as const) : undefined }),
			'data-part': part,
			'aria-label': part === 'key' ? 'Key' : 'Value',
			'aria-invalid': note === undefined ? undefined : ('true' as const),
			'data-clash': isClash ? ('' as const) : undefined,
			'aria-describedby': note === undefined && !isClash ? undefined : `${id}-line-${row.id}`,
			readonly: locked || busy ? ('' as const) : undefined,
			autocomplete: 'off' as const
		});
		const inputOf = (row: Row, part: Part, note: string | undefined, isClash = false) =>
			Input(h, {
				class: cn(
					isClash && 'border-warning',
					locked && LOCKED,
					locked && !busy && 'read-only:opacity-100'
				),
				props: { value: row[part] },
				onUpdate: ({ value }) => RowsMessage.Typed({ id: row.id, part, text: value })
			}).attrs(attrsOf(row, part, note, isClash));
		return h.div
			.ref(Rows)
			.class('flex min-w-0 flex-col gap-2')
			.attrs({ role: 'group', 'aria-labelledby': labelOf(id), 'aria-describedby': describedBy })
			.children(
				rows.length > 0 &&
					h.div
						.class(cn(GRID, 'text-xs text-muted-foreground'))
						.attr('aria-hidden', 'true')
						.children(h.span.children('Key'), h.span.children('Value')),
				rows.map((row, index) => {
					const { key, value, text, clash } = notesOf(row, index);
					const name = row.key.trim();
					return h.div
						.key(String(row.id))
						.class(GRID)
						.attrs({ role: 'group', 'aria-label': `Line ${index + 1}`, 'data-row': String(row.id) })
						.children(
							inputOf(row, 'key', key),
							inputOf(row, 'value', value, clash !== undefined),
							!locked &&
								Button(h, {
									variant: 'ghost',
									size: 'icon',
									class: 'text-muted-foreground',
									props: { type: 'button', disabled: busy },
									onPress: RowsMessage.Removed({ id: row.id })
								})
									.attr('aria-label', name === '' ? `Remove line ${index + 1}` : `Remove ${name}`)
									.children(Icon(h, XIcon)),
							(text !== '' || clash) &&
								h.div
									.class('col-span-full pb-1')
									.children(
										clash
											? clashNote(clash, row.value, `${id}-line-${row.id}`)
											: h.p
													.id(`${id}-line-${row.id}`)
													.class('text-sm text-pretty wrap-anywhere text-destructive')
													.attr('role', 'alert')
													.children(text)
									)
						);
				}),
				elsewhere.map((each) =>
					h.div
						.key(`gone ${each.key}`)
						.class('pb-1')
						.children(
							each.clash
								? [
										h.p.class('text-sm font-medium wrap-anywhere').children(each.key),
										clashNote(each, null)
									]
								: h.p
										.class('text-sm text-pretty wrap-anywhere text-destructive')
										.attr('role', 'alert')
										.children(`${each.key}: ${each.text}`)
						)
				),
				!locked &&
					(isFull
						? h.p
								.class('text-sm text-muted-foreground')
								.attrs({ role: 'status' })
								.children(`This list holds at most ${most} ${most === 1 ? 'entry' : 'entries'}.`)
						: Button(h, {
								variant: 'outline',
								size: 'sm',
								class: 'w-fit',
								props: { type: 'button', disabled: busy },
								onPress: RowsMessage.Added()
							})
								.attrs({
									'data-add': '',
									id: first ? undefined : id,
									autofocus: autofocus && !first ? '' : undefined,
									'aria-label': `Add a line to ${title.toLowerCase()}`
								})
								.children(Icon(h, PlusIcon), 'Add a line'))
			);
	}
});

export const EntriesInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, id, draft, readOnly, busy, autofocus, told = [], onChange, onKept } = entered;
	if (readOnly && draft === '') return LockedInput(h, entered);
	const mistakes = mistakesIn(typedIn(draft)).some(({ key, value }) => key ?? value);
	const { error, ...rest } = entered;
	const { options, describedBy } = controlOf(mistakes ? rest : { ...rest, error });
	return Field(
		h,
		{ ...options, isGroup: true },
		EntryRows(h, {
			key: field.id,
			props: {
				id,
				title: field.title,
				draft,
				most: field.most,
				locked: readOnly,
				busy,
				autofocus,
				invalid: error !== undefined,
				describedBy,
				told
			},
			onEmit: {
				Changed: ({ draft }) => onChange(draft),
				Kept: ({ key }) => onKept?.([key])
			}
		})
	);
};
