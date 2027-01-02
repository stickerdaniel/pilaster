import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import { Command, Renderer, UiSchema, type Component, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import type { SortableListAnnouncement } from 'effect/ui/kit';
import {
	ArrowDownIcon,
	ArrowUpIcon,
	Badge,
	Button,
	ChevronUpIcon,
	CLASHES,
	clashChoices,
	cn,
	CopyIcon,
	DropdownMenu,
	Field,
	FieldNotes,
	Icon,
	labelOf,
	noteOf,
	PlusIcon,
	SortableList,
	SortableListContent,
	SortableListHandle,
	SortableListItem,
	SortableListStatus,
	SortableListSteps,
	Trash2Icon,
	type IconData,
	type Sides
} from '#repo/components/internal';
import { inLanguage, RECORD_OF_PART } from '#repo/core/internal';
import { emptiedBy, type AnyBoundField, type ReadChoices } from '#repo/fields/internal';
import type { FormFiles } from '../files/late-files.ts';
import { MayStart, UploadState, Uploads, type AsksSource, type Starts } from '../files/uploads.ts';
import { FocusInput, ShowFocused } from '../focus-in-form.ts';
import { isLost, moveFocus, unlessLeft } from '../focus.ts';
import type { Adding } from './adding.ts';
import { isLine, lackingIn, ownerOf, wholeTitleOf, type Entry, type Problem } from './entries.ts';
import { capital, valuesOf, type Kit } from './kit.ts';
import { DragByHandle } from './drag-by-handle.ts';
import type { FileLines, SeveralFiles } from './file-lines.ts';
import { inLineGroups, LineGroup } from './line-group.ts';
import {
	draftOfRows,
	inputIn,
	keyOfPart,
	labelWith,
	nameIn,
	ordered,
	partDraftsOf,
	partIn,
	rowsIn,
	thereIn,
	type PartRow
} from './part-drafts.ts';

const Row = Schema.Struct({
	id: Schema.String,
	drafts: Schema.Record(Schema.String, Schema.String),
	removed: Schema.optionalKey(Schema.Boolean)
});

const Told = Schema.Struct({
	key: Schema.String,
	text: Schema.String,
	by: Schema.UndefinedOr(Schema.String)
});
type Told = typeof Told.Type;

const Went = Schema.Struct({ turn: Schema.Int, key: Schema.NullOr(Schema.String) });

const LinesProps = Schema.Struct({
	id: Schema.String,
	form: Schema.String,
	named: Schema.Boolean,
	help: Schema.UndefinedOr(Schema.String),
	draft: Schema.String,
	before: Schema.String,
	label: Schema.String,
	language: Schema.String,
	busy: Schema.Boolean,
	autofocus: Schema.Boolean,
	leads: Schema.Boolean,
	told: Schema.Array(Told),
	went: Went,
	uploads: Uploads,
	record: Schema.NullOr(Schema.String),
	adding: Schema.Unknown as unknown as Schema.Codec<Adding | null | undefined, unknown>
});
type LinesProps = typeof LinesProps.Type;

type ShownProps = Pick<LinesProps, 'id' | 'named' | 'draft' | 'label' | 'help'> & {
	readonly error: string | undefined;
};

const LinesModel = Schema.Struct({
	rows: Schema.Array(Row),
	label: Schema.String,
	sent: Schema.String,
	open: Schema.NullOr(Schema.String),
	told: Schema.Array(Schema.String),
	turn: Schema.Int,
	said: Schema.String,
	mine: Schema.NullOr(Schema.Struct({ order: Schema.Array(Schema.String), before: Schema.String }))
});
type LinesModel = typeof LinesModel.Type;

const Step = Schema.Literals(['first', 'up', 'down']);
type Step = typeof Step.Type;

const LinesMessage = UiSchema.TaggedEnum({
	ChangedProps: {},
	Toggled: { part: Schema.String },
	Added: { rows: Schema.Array(Row), uploads: MayStart },
	Dropped: { part: Schema.String },
	Typed: {
		part: Schema.String,
		input: Schema.String,
		draft: Schema.String,
		name: Schema.String,
		upload: MayStart
	},
	MovedUpload: { id: Schema.String, state: UploadState },
	Moved: { part: Schema.String, step: Step },
	Sorted: { from: Schema.Int, to: Schema.Int },
	Asked: { after: Schema.NullOr(Schema.String), like: Schema.NullOr(Schema.String) },
	Made: {
		id: Schema.String,
		after: Schema.NullOr(Schema.String),
		like: Schema.NullOr(Schema.String)
	},
	Removed: { part: Schema.String },
	Restored: { part: Schema.String },
	TookTheirs: { key: Schema.String },
	KeptMine: { keys: Schema.Array(Schema.String) },
	TookMine: {}
});
type LinesMessage = typeof LinesMessage.Type;

const LinesEvents = UiSchema.TaggedEnum({
	Changed: {
		draft: Schema.String,
		label: Schema.String,
		upload: MayStart
	},
	MovedUpload: { id: Schema.String, state: UploadState },
	Kept: { keys: Schema.Array(Schema.String) }
});

const LineMessage = UiSchema.TaggedEnum({
	Pressed: { what: Schema.Literals(['toggle', 'up', 'down', 'restore']) },
	Picked: { value: Schema.String }
});
const LineEvents = UiSchema.TaggedEnum({ Did: { what: Schema.String } });

type SortableListParts = Component.Headless.Parts<typeof SortableList>;

type LinesHtml = Html.H<LinesMessage>;
interface HtmlWithUncomparedList extends LinesHtml {
	readonly list: SortableListParts;
}
type LineInput = View.Input<LinesMessage, ReadChoices | AsksSource>;
type LineContent = View.Content<LinesMessage, ReadChoices | AsksSource>;
type LookComparedByIdentity = readonly [
	row: PartRow,
	number: number,
	count: number,
	last: boolean,
	body: string,
	start: string | undefined,
	autofocus: boolean,
	busy: boolean,
	full: string,
	fresh: boolean,
	label: string
];

const LIST =
	'isolation-auto has-[>[data-dragging]]:after:fixed has-[>[data-dragging]]:after:inset-0 has-[>[data-dragging]]:after:z-10';
const FRAMED =
	'-mx-4 border-y sm:mx-0 sm:rounded-md sm:border sm:not-has-[>[data-raised]]:overflow-clip';

const Lines = Html.ref('PartLines', 'div');

const FocusLine = Command.make(
	'FocusLine',
	{ args: { ref: Renderer.Ref, part: Schema.String, at: Schema.String } },
	({ ref, part, at }) =>
		unlessLeft(ref, (lines) => {
			const line = lines.querySelector(`[data-part="${CSS.escape(part)}"]`);
			moveFocus(
				line?.querySelector<HTMLElement>(at) ??
					lines.querySelector<HTMLElement>('button:not([data-sortable-handle])')
			);
		})
);

const FocusIfReplaced = Command.make(
	'FocusIfReplaced',
	{ args: { ref: Renderer.Ref, id: Schema.String } },
	({ ref, id }) =>
		unlessLeft(ref, (lines) => {
			if (isLost() || document.activeElement?.contains(lines))
				moveFocus(lines.querySelector<HTMLElement>(`#${CSS.escape(id)}`));
		})
);

const PLACES = {
	line: '[data-at=line], [data-at=menu] button',
	restore: '[data-at=restore], [data-slot=file-row-undo]',
	remedy:
		'[data-at=note] button, [data-at=line], [data-at=menu] button, [data-at=restore], [data-slot=file-row-undo]'
};

const focusLine = (part: string, at: keyof typeof PLACES) =>
	FocusLine.make({ ref: Lines, part, at: PLACES[at] }).pipe(Command.asNoop);

const STEPS_CLASS = 'px-4 pt-1 pb-3 md:pointer-fine:hidden';
const STEPS = { up: 'Up', down: 'Down', putBack: 'Put back', placeHere: 'Place here' };

const NewPart = Command.make('NewPart', {}, () => Effect.sync(() => SecureRandom.uuidV4Unsafe()));

const PartLine = Html.component({
	name: 'PartLine',
	props: Schema.Struct({
		id: Schema.String,
		noun: Schema.String,
		number: Schema.Int,
		title: Schema.String,
		summary: Schema.String,
		problems: Schema.Int,
		open: Schema.Boolean,
		fresh: Schema.Boolean,
		removed: Schema.Boolean,
		last: Schema.Boolean,
		busy: Schema.Boolean,
		start: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean,
		full: Schema.String
	}),
	model: Schema.Struct({}),
	message: LineMessage,
	events: LineEvents,
	restore: false
}).make({
	init: () => ({}),
	update: {
		Pressed: ($, { what }) => $.emit(LineEvents.Did({ what })),
		Picked: ($, { value }) => $.emit(LineEvents.Did({ what: value }))
	},
	view: (h) => {
		const { id, noun, number, title, summary, problems, open, fresh, removed, last } = h.props;
		const { busy, start, autofocus, full } = h.props;
		const name = title === '' ? `Untitled ${noun}` : title;
		const whenFull = full === '' ? {} : { note: full };
		const tool = (what: 'toggle' | 'up' | 'down', label: string, icon: IconData, isOff = false) =>
			Button(h, {
				variant: 'ghost',
				size: 'icon-sm',
				class: cn('text-muted-foreground', what !== 'toggle' && 'max-md:hidden'),
				props: { type: 'button', disabled: busy || isOff, focusableWhenDisabled: true },
				onPress: LineMessage.Pressed({ what })
			})
				.attr('aria-label', label)
				.children(Icon(h, icon));
		const text = [
			h.span
				.class(
					cn(
						'w-7 shrink-0 text-right text-muted-foreground tabular-nums',
						problems > 0 && 'text-destructive'
					)
				)
				.children(!removed && String(number)),
			h.span.class('flex min-w-0 flex-1 items-baseline gap-x-3 max-md:flex-col').children(
				h.span.class('flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5').children(
					h.span
						.class(
							cn(
								'min-w-0 text-pretty wrap-anywhere',
								removed ? 'text-muted-foreground line-through' : 'font-medium',
								title === '' && 'font-normal text-muted-foreground',
								problems > 0 && !removed && 'text-destructive'
							)
						)
						.children(name),
					fresh && !removed && Badge(h, { variant: 'secondary' }).key('new').children('New'),
					problems > 0 &&
						Badge(h, { variant: 'destructive' })
							.key('problems')
							.children(`${problems} ${problems === 1 ? 'problem' : 'problems'}`)
				),
				!open &&
					h.span
						.class('text-muted-foreground md:text-right')
						.children(removed ? 'Removed' : summary)
			)
		];
		const LINE = 'flex min-w-0 flex-1 gap-2 py-2.5 pr-2 text-left md:py-1.5';
		return h.div
			.class(cn('flex min-w-0 flex-1', removed ? 'items-center' : 'items-start'))
			.children(
				removed
					? h.div.class(LINE).children(text)
					: h.button
							.class(
								cn(
									LINE,
									'rounded-md outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50'
								)
							)
							.attrs({
								id: start,
								type: 'button',
								'data-at': 'line',
								'aria-expanded': open ? 'true' : 'false',
								'aria-controls': open ? id : undefined,
								autofocus: autofocus ? '' : undefined
							})
							.on('click', LineMessage.Pressed({ what: 'toggle' }))
							.children(text),
				removed
					? Button(h, {
							variant: 'outline',
							size: 'sm',
							class: 'max-md:h-10',
							props: { type: 'button', disabled: busy || full !== '', focusableWhenDisabled: true },
							onPress: LineMessage.Pressed({ what: 'restore' })
						})
							.attrs({
								'data-at': 'restore',
								'aria-label': `Restore ${name}`,
								title: full === '' ? undefined : full
							})
							.children('Restore')
					: h.div.class('flex max-md:[&_button]:size-10').children(
							open
								? [
										tool('up', `Move ${noun} ${number} up`, ArrowUpIcon, number === 1),
										tool('down', `Move ${noun} ${number} down`, ArrowDownIcon, last),
										tool('toggle', `Close ${noun} ${number}`, ChevronUpIcon)
									]
								: DropdownMenu(h, {
										props: {
											label: `Actions for ${noun} ${number}`,
											variant: 'ghost',
											size: 'icon-sm',
											items: [
												...(number === 1 || busy
													? []
													: [{ value: 'up', label: 'Move up', danger: false }]),
												...(last || busy
													? []
													: [{ value: 'down', label: 'Move down', danger: false }]),
												...(busy
													? []
													: [
															{ value: 'below', label: 'Add below', danger: false, ...whenFull },
															{ value: 'copy', label: 'Duplicate', danger: false, ...whenFull },
															{ value: 'remove', label: 'Remove', danger: true, apart: true }
														])
											]
										},
										onEmit: {
											Opened: () => undefined,
											Picked: ({ value }) => LineMessage.Picked({ value })
										}
									})
						)
			);
	}
});

const partLinesOf = (
	{ resource }: Kit,
	own: AnyBoundField,
	files?: FormFiles,
	severalFiles?: SeveralFiles
) => {
	const drafts = partDraftsOf(own);
	const several = severalFiles?.(own, drafts);
	const { inner, noun, field } = drafts;
	const { title, columns } = own;
	const { parts, most = Infinity } = own;
	const byInput = Object.fromEntries(columns.map((column) => [column.id, column]));
	const [first] = inner;
	const fullText = `This list holds at most ${most} ${most === 1 ? noun.one : noun.other}.`;
	type Shown = { readonly label: string; readonly title: string; readonly summary: string };
	const known = new WeakMap<PartRow, Shown>();

	const wordsIn = (column: AnyBoundField, values: object, row: PartRow, label: string) =>
		column.text({
			value: valuesOf(values)[column.id] as never,
			label: nameIn(label, column.id, row.drafts[column.id] ?? '')
		});
	const textIn = (column: AnyBoundField, values: object, row: PartRow, label: string) => {
		const text = wordsIn(column, values, row, label);
		if (text === '' || column.kind === 'boolean')
			return text !== '' && valuesOf(values)[column.id] === true ? column.title : '';
		return column.kind === 'number' ? `${column.title}: ${text}` : text;
	};

	const shownOf = (row: PartRow, label: string): Shown => {
		const last = known.get(row);
		if (last?.label === label) return last;
		const [values = {}] = drafts.sent(draftOfRows([{ id: row.id, drafts: row.drafts }]), []);
		const lead = columns.find(({ id }) => id === parts?.title);
		const others = columns.filter((column) => column !== lead && column.size === 'short');
		const texts = others.map((column) => textIn(column, values, row, label)).filter(Boolean);
		const shown = {
			label,
			title: lead ? wordsIn(lead, values, row, label).trim() : '',
			summary: texts.slice(0, 2).join(', ')
		};
		known.set(row, shown);
		return shown;
	};
	const nameOf = (row: PartRow, label: string, number: number) => {
		const { title } = shownOf(row, label);
		return title === '' ? `${capital(noun.one)} ${number}` : title;
	};

	const idsOf = (rows: readonly PartRow[]) => rows.map(({ id }) => id);
	const mineId = (id: string) => `${id}-mine`;
	const inputId = (id: string, part: string, input: string) =>
		`${id}-${encodeURIComponent(part)}-${input}`;

	const firstTold = (rows: readonly PartRow[], told: readonly Told[]) => {
		const there = thereIn(rows).map(({ id }) => id);
		const among = there.map((id) => told.find(({ key }) => partIn(key) === id));
		return among.find((each) => each !== undefined);
	};

	const startWith = ({ draft, label, told, went }: LinesProps): LinesModel => {
		const rows = rowsIn(draft);
		const refused = firstTold(rows, told);
		return {
			rows,
			label,
			sent: draft,
			open: refused ? partIn(refused.key) : null,
			told: told.map(({ key }) => key),
			turn: went.turn,
			said: '',
			mine: null
		};
	};

	type Update = Component.Update<LinesModel, LinesMessage, typeof LinesEvents.Type, LinesProps>;

	const change = (
		$: Update,
		rows: readonly PartRow[],
		more: Partial<Pick<LinesModel, 'open' | 'said' | 'label' | 'mine'>> = {},
		upload?: Starts
	) => {
		const next = { ...$.model, said: '', ...more, rows, sent: draftOfRows(rows) };
		return $.set(next).emit(LinesEvents.Changed({ draft: next.sent, label: next.label, upload }));
	};

	const numbersOf = (rows: readonly PartRow[]): Readonly<Record<string, number>> =>
		Object.fromEntries(thereIn(rows).map(({ id }, at) => [id, at + 1]));
	const numberOf = (rows: readonly PartRow[], part: string) =>
		thereIn(rows).findIndex(({ id }) => id === part) + 1;

	const focusAt = ({ id }: LinesProps, key: string) => {
		const [part, input] = [partIn(key), inputIn(key)];
		return input === ''
			? focusLine(part, 'remedy')
			: FocusInput.make({ ref: Lines, id: inputId(id, part, input) }).pipe(Command.asNoop);
	};

	const follow = ($: Update) => {
		const { props, model } = $;
		const { draft, label, told, went, leads } = props;
		const isSent = draft === model.sent;
		const rows = isSent ? model.rows : rowsIn(draft);
		const keys = told.map(({ key }) => key);
		const isAsked = went.turn !== model.turn;
		const wanted = isAsked ? went.key : null;
		const isRefused = (isAsked && wanted === null) || keys.some((key) => !model.told.includes(key));
		const isTold = keys.some((key) => partIn(key) === model.open);
		const refused = isRefused && !isTold ? firstTold(rows, told) : undefined;
		const opened = wanted || refused?.key;
		const open = opened === undefined ? model.open : partIn(opened);
		const next = $.set({
			...model,
			rows,
			label,
			sent: draft,
			told: keys,
			turn: went.turn,
			mine: isSent ? model.mine : null,
			open: thereIn(rows).some(({ id }) => id === open) ? open : null
		});
		const [leading] = keys;
		if (wanted !== null) return next.run(focusAt(props, wanted));
		if (!isRefused || !leads || leading === undefined || inputIn(leading) !== '') return next;
		return next.run(focusAt(props, leading));
	};

	const placed = ($: Update, row: PartRow, next: readonly PartRow[]) => {
		const number = numberOf(next, row.id);
		const name = nameOf(row, $.model.label, number);
		return change($, next, {
			said: `${name} is now number ${number} of ${thereIn(next).length}.`,
			mine: null
		});
	};

	const moved = ($: Update, part: string, step: Step) => {
		const { rows } = $.model;
		const there = thereIn(rows);
		const at = there.findIndex(({ id }) => id === part);
		const row = there[at];
		const other = there[step === 'first' ? 0 : at + (step === 'up' ? -1 : 1)];
		if (!row || !other || row === other) return $.model;
		const others = rows.filter((each) => each !== row);
		const next = others.toSpliced(others.indexOf(other) + (step === 'down' ? 1 : 0), 0, row);
		return placed($, row, next).run(ShowFocused.make({ ref: Lines }).pipe(Command.asNoop));
	};

	const sorted = ($: Update, from: number, to: number) => {
		const { rows } = $.model;
		const row = rows[from];
		return row ? placed($, row, rows.toSpliced(from, 1).toSpliced(to, 0, row)) : $.model;
	};

	const made = (
		$: Update,
		{ id, after, like }: Extract<LinesMessage, { readonly _tag: 'Made' }>
	) => {
		const { rows, label } = $.model;
		if (thereIn(rows).length >= most) return $.model;
		const model = rows.find((row) => row.id === like);
		const empty = Object.fromEntries(inner.map(({ field }) => [field.id, field.empty]));
		const row = { id, drafts: model?.drafts ?? empty };
		const at = rows.findIndex((row) => row.id === after);
		const next = rows.toSpliced(at < 0 ? rows.length : at + 1, 0, row);
		const number = numberOf(next, id);
		const said = model
			? `${nameOf(model, label, number - 1)} copied as number ${number}.`
			: `${capital(noun.one)} ${number} added.`;
		const start = inputId($.props.id, id, first?.field.id ?? '');
		return change($, next, { open: id, said }).run(
			FocusInput.make({ ref: Lines, id: start }).pipe(Command.asNoop)
		);
	};

	const added = ($: Update, given: readonly PartRow[], uploads: Starts | undefined) => {
		const { rows } = $.model;
		const taken = given.slice(0, Math.max(0, most - thereIn(rows).length));
		const [first] = taken;
		if (!first)
			return uploads ? change($, rows, {}, { asks: 'asks' in uploads && uploads.asks }) : $.model;
		const said = `${taken.length} ${taken.length === 1 ? noun.one : noun.other} added.`;
		const id = inputId($.props.id, first.id, several?.input ?? '');
		return change($, [...rows, ...taken], { said }, uploads).run(
			FocusIfReplaced.make({ ref: Lines, id }).pipe(Command.asNoop)
		);
	};

	const dropped = ($: Update, part: string) => {
		const { rows, label } = $.model;
		const at = rows.findIndex(({ id }) => id === part);
		const row = rows[at];
		if (!row) return $.model;
		const others = rows.toSpliced(at, 1);
		const { id } = others[at] ?? others[at - 1] ?? { id: '' };
		const said = `${nameOf(row, label, numberOf(rows, part))} removed.`;
		return change($, others, { said }).run(focusLine(id, 'line'));
	};

	const typed = (
		$: Update,
		{ part, input, draft, name, upload }: Extract<LinesMessage, { readonly _tag: 'Typed' }>
	) => {
		const emptied = emptiedBy(byInput, input);
		const rows = $.model.rows.map((row) =>
			row.id === part ? { ...row, drafts: { ...row.drafts, ...emptied, [input]: draft } } : row
		);
		const { label } = $.model;
		const isNamed = name !== '' && byInput[input]?.relation;
		const shown = isNamed ? labelWith(label, input, [[draft, name]]) : label;
		if ($.props.adding?.asks(byInput[input], draft))
			return $.emit(LinesEvents.Changed({ draft: draftOfRows(rows), label: shown, upload }));
		const next = change($, rows, { label: shown }, upload);
		return input === several?.input && !upload ? next.run(focusLine(part, 'line')) : next;
	};

	const tookMine = ($: Update) => {
		const { rows, mine } = $.model;
		return mine
			? change($, ordered(rows, mine.order), { said: 'Your order is back.', mine: null }).run(
					focusLine('', 'line')
				)
			: $.model;
	};

	const tookTheirs = ($: Update, key: string) => {
		const { rows } = $.model;
		const { before: held, id: list } = $.props;
		const before = rowsIn(held);
		if (key === '')
			return change($, ordered(rows, idsOf(before)), {
				said: 'Their order is back.',
				mine: { order: idsOf(rows), before: held }
			}).run(FocusInput.make({ ref: Lines, id: mineId(list) }).pipe(Command.asNoop));
		const [part, input] = [partIn(key), inputIn(key)];
		const theirs = before.find(({ id }) => id === part);
		const at = rows.findIndex(({ id }) => id === part);
		if (!theirs) {
			const others = rows.toSpliced(at, 1);
			const { id } = others[at] ?? others[at - 1] ?? { id: '' };
			return change($, others, { open: null }).run(focusLine(id, 'line'));
		}
		const mine = rows[at];
		const value = theirs.drafts[input] ?? '';
		const taken =
			input === '' || !mine ? theirs : { ...mine, drafts: { ...mine.drafts, [input]: value } };
		return change($, rows.with(at, taken)).run(focusAt($.props, key));
	};

	const keptMine = ($: Update, keys: readonly string[]) => {
		const [key = ''] = keys;
		const isRemoved = $.model.rows.some(({ id, removed }) => id === partIn(key) && removed);
		return $.set($.model)
			.emit(LinesEvents.Kept({ keys }))
			.run(isRemoved ? focusLine(partIn(key), 'restore') : focusAt($.props, key));
	};

	const did = (part: string, what: string) => {
		if (what === 'first' || what === 'up' || what === 'down')
			return LinesMessage.Moved({ part, step: what });
		if (what === 'below') return LinesMessage.Asked({ after: part, like: null });
		if (what === 'copy') return LinesMessage.Asked({ after: part, like: part });
		if (what === 'remove') return LinesMessage.Removed({ part });
		if (what === 'restore') return LinesMessage.Restored({ part });
		if (what === 'drop') return LinesMessage.Dropped({ part });
		return LinesMessage.Toggled({ part });
	};
	const withList = (h: LinesHtml, list: SortableListParts): HtmlWithUncomparedList =>
		Object.assign(Object.create(h), { list });

	const handleOf = (h: HtmlWithUncomparedList, { id }: PartRow, number: number) =>
		SortableListHandle(h, h.list, {
			id,
			label: `Move ${noun.one} ${number}`,
			class: 'size-8 max-md:h-10 pointer-coarse:after:-inset-1.5'
		});

	const line = (
		h: HtmlWithUncomparedList,
		look: LookComparedByIdentity,
		problems: number,
		isOpen: boolean,
		[notes, fields]: readonly [LineInput, LineInput]
	) => {
		const { list } = h;
		const [row, number, count, last, body, start, autofocus, busy, full, fresh, label] = look;
		const isRemoved = row.removed === true;
		const { title, summary } = shownOf(row, label);
		return SortableListItem(h, list, {
			id: row.id,
			class:
				'border-t first:border-transparent data-dragging:z-20 sm:first:rounded-t-[calc(var(--radius-md)-1px)] sm:last:rounded-b-[calc(var(--radius-md)-1px)]'
		})
			.attr('data-part', row.id)
			.onMount(DragByHandle())
			.children(
				h.div
					.class(
						cn(
							'flex px-1 py-0.5 md:py-1.25',
							isOpen && 'rounded-t-[inherit] border-b bg-muted/50',
							isRemoved ? 'items-center pr-4' : 'items-start'
						)
					)
					.children(
						isRemoved || count < 2 ? h.span.class('size-8 shrink-0') : handleOf(h, row, number),
						PartLine(h, {
							key: row.id,
							props: {
								id: body,
								noun: noun.one,
								number,
								title,
								summary,
								problems,
								open: isOpen,
								fresh,
								removed: isRemoved,
								last,
								busy,
								start,
								autofocus,
								full
							},
							onEmit: { Did: ({ what }) => did(row.id, what) }
						})
					),
				SortableListSteps(h, list, { ...STEPS, id: row.id, class: STEPS_CLASS }),
				h.div.children(
					!isOpen && notes,
					isOpen &&
						h.div
							.key('fields')
							.id(body)
							.class('@container')
							.attrs({ role: 'group', 'aria-label': `${capital(noun.one)} ${number}` })
							.children(notes, fields)
				)
			);
	};
	const closedLine = (h: HtmlWithUncomparedList, ...look: LookComparedByIdentity) =>
		line(h, look, 0, false, [false, false]);

	const linesView = Html.component({
		name: `${resource.resourceName} ${own.id}`,
		props: LinesProps,
		model: LinesModel,
		message: LinesMessage,
		events: LinesEvents,
		restore: false
	}).make({
		init: ({ props }) => startWith(props),
		onPropsChange: () => LinesMessage.ChangedProps(),
		update: {
			ChangedProps: follow,
			Toggled: ($, { part }) =>
				$.set({ ...$.model, open: $.model.open === part ? null : part }).run(
					focusLine(part, 'line')
				),
			Added: ($, { rows, uploads }) => added($, rows, uploads),
			Dropped: ($, { part }) => dropped($, part),
			Typed: typed,
			MovedUpload: ($, { id, state }) => $.emit(LinesEvents.MovedUpload({ id, state })),
			Moved: ($, { part, step }) => moved($, part, step),
			Sorted: ($, { from, to }) => sorted($, from, to),
			Asked: ($, { after, like }) =>
				$.run(NewPart.make().pipe(Command.map((id) => LinesMessage.Made({ id, after, like })))),
			Made: made,
			Removed: ($, { part }) => {
				const { rows, label, open } = $.model;
				const row = rows.find(({ id }) => id === part);
				if (!row) return $.model;
				const said = `${nameOf(row, label, numberOf(rows, part))} removed.`;
				const next = rows.map((each) => (each === row ? { ...row, removed: true } : each));
				return change($, next, { said, open: open === part ? null : open }).run(
					focusLine(part, 'restore')
				);
			},
			Restored: ($, { part }) => {
				const { rows, label } = $.model;
				if (thereIn(rows).length >= most) return $.model;
				const next = rows.map(({ removed, ...row }) =>
					removed && row.id !== part ? { ...row, removed } : row
				);
				const row = next.find(({ id }) => id === part);
				const number = numberOf(next, part);
				const said = row ? `${nameOf(row, label, number)} restored as number ${number}.` : '';
				return change($, next, { said }).run(focusLine(part, 'line'));
			},
			TookTheirs: ($, { key }) => tookTheirs($, key),
			KeptMine: ($, { keys }) => keptMine($, keys),
			TookMine: tookMine
		},
		view: (h, { rows, label, open, said, mine }) => {
			const { id, form, named, help, before, language, busy, autofocus, told } = h.props;
			const { uploads, record } = h.props;
			const held = new Map(rowsIn(before).map((row) => [row.id, row]));
			const there = thereIn(rows);
			const [top] = there;
			const numbers = numbersOf(rows);
			const isFull = there.length >= most;
			const full = isFull ? fullText : '';
			const noteAt = (key: string) => told.filter((each) => each.key === key);
			const elsewhere = told.filter(
				({ key }) => key === '' || !rows.some((row) => row.id === partIn(key))
			);
			const textsOf = (notes: readonly Told[]) =>
				notes.length === 0 ? undefined : notes.map(({ text }) => text).join(' ');
			const choicesFor = (keys: readonly string[], what: string, sides: Sides) => {
				const [key = ''] = keys;
				const on = {
					theirs: LinesMessage.TookTheirs({ key }),
					mine: LinesMessage.KeptMine({ keys })
				};
				if (key === '')
					return [
						{ label: 'Use their order', onPress: on.theirs },
						{ label: 'Keep your order', onPress: on.mine }
					];
				const choices = clashChoices(sides, 'Keep', on, what);
				return sides.mine === null ? choices.slice(1) : choices;
			};
			const notesFor = (notes: readonly Told[], what: string, sides: Sides) => {
				const [first] = notes;
				const text = textsOf(notes);
				if (first?.by === undefined || text === undefined) return { error: text };
				const keys = notes.map(({ key }) => key);
				const choices = busy ? [] : choicesFor(keys, what, sides);
				return { clash: { by: first.by, text, choices } };
			};

			const sidesOf = (row: PartRow, field: AnyBoundField) => {
				const shownAs = (draft: string | undefined) =>
					draft === undefined
						? undefined
						: field.textOf(draft, nameIn(label, field.id, draft)) || 'empty';
				return {
					theirs: shownAs(held.get(row.id)?.drafts[field.id]),
					mine: shownAs(row.drafts[field.id])
				};
			};

			const inputOf = (
				row: PartRow,
				entry: Entry,
				lacking: readonly Entry[],
				isInRow = false
			): LineContent => {
				const { field, optional } = entry;
				const { language: own, size } = field;
				const notes = noteAt(keyOfPart(row.id, field.id));
				const draft = row.drafts[field.id];
				const former = held.get(row.id)?.drafts[field.id];
				const was = former === undefined || former === draft ? undefined : former;
				const sides = sidesOf(row, field);
				const isFormer = was !== undefined && (field.kind !== 'file' || draft !== '');
				const about = {
					id: inputId(id, row.id, field.id),
					form,
					optional,
					busy,
					help: isFormer ? `Was ${sides.theirs}` : field.help,
					clips: isFormer,
					...notesFor(notes, inLanguage(wholeTitleOf(field).toLowerCase(), own), sides)
				};
				const typed = (draft: string, name = '', upload?: Starts) =>
					LinesMessage.Typed({ part: row.id, input: field.id, draft, name, upload });
				const draw = (look: { readonly bare?: boolean; readonly placeholder?: string } = {}) =>
					field.input(h, {
						...about,
						...look,
						list: drafts.field.id,
						drafts: row.drafts,
						record: { id: row.id, [RECORD_OF_PART]: record },
						label: nameIn(label, field.id, draft ?? ''),
						missing: lacking.includes(entry),
						invalid: about.error !== undefined,
						onChange: typed,
						...h.props.adding?.at(`${drafts.field.id} ${row.id} ${field.id}`, field, draft)
					});
				if (isInRow)
					return h.div
						.class(cn('contents', about.clash && CLASHES))
						.attr('data-slot', 'field')
						.children(
							draw({ bare: true, placeholder: field.title }),
							FieldNotes(h, { ...about, help: undefined })
						);
				return h.div
					.key(field.id)
					.class(
						cn(
							'grid min-w-0',
							(size !== 'short' || ownerOf(entry) === parts?.title) && '@xl:col-span-full'
						)
					)
					.attr('hidden', own && language !== '' && own.code !== language ? '' : undefined)
					.children(
						files && field.kind === 'file'
							? files.draw(h, {
									...about,
									field,
									at: `${drafts.field.id}.${field.id}`,
									draft,
									before: former,
									uploads,
									record,
									onChange: typed,
									onMoved: (id, state) => LinesMessage.MovedUpload({ id, state })
								})
							: draw()
					);
			};

			const GRID = 'grid grid-cols-1 gap-x-7 gap-y-6 @xl:grid-cols-2';
			const inputsOf = (row: PartRow, among = inner) => {
				const lacking = lackingIn(inner, row.drafts);
				return inLineGroups(among).flatMap((group) => {
					const [lead] = group;
					const inputs = group.map((entry) => inputOf(row, entry, lacking));
					return isLine(lead.field)
						? LineGroup(
								h,
								{ id: inputId(id, row.id, ownerOf(lead)), first: lead, grid: GRID },
								inputs
							)
						: inputs;
				});
			};

			const footButton = (row: PartRow, what: 'copy' | 'remove', text: string, icon: IconData) => {
				const isOff = busy || (what === 'copy' && isFull);
				const number = numberOf(rows, row.id);
				return Button(h, {
					variant: 'outline',
					size: 'sm',
					class: 'gap-1.5 max-md:h-10 max-md:flex-1',
					props: { type: 'button', disabled: isOff, focusableWhenDisabled: true },
					onPress: did(row.id, what)
				})
					.attr('aria-label', `${text} ${noun.one} ${number}`)
					.children(Icon(h, icon), text);
			};

			const partNotes = (row: PartRow) => {
				const file = several && inner.find(({ field }) => field.id === several.input)?.field;
				const fileKey = keyOfPart(row.id, file?.id);
				const notes = row.removed
					? told.filter(({ key }) => partIn(key) === row.id)
					: [...noteAt(keyOfPart(row.id)), ...(file ? noteAt(fileKey) : [])];
				const number = numberOf(rows, row.id);
				const what = row.removed ? nameOf(row, label, number) : `${noun.one} ${number}`;
				return (
					notes.length > 0 &&
					h.div
						.key('notes')
						.class(row.removed ? 'pr-4 pb-4 pl-18' : several ? 'px-3 pb-3' : 'px-4 pt-4')
						.attr('data-at', 'note')
						.children(
							FieldNotes(h, {
								id: inputId(id, row.id, 'part'),
								...notesFor(
									notes,
									what,
									file && !row.removed && notes[0]?.key === fileKey
										? sidesOf(row, file)
										: {
												theirs: held.has(row.id) ? undefined : null,
												mine: row.removed ? null : undefined
											}
								)
							})
						)
				);
			};

			const saidOf = ({ _tag, id, position }: SortableListAnnouncement) => {
				if (_tag === 'Dropped') return 'Placed.';
				if (_tag === 'Cancelled') return 'Put back.';
				const row = rows.find((row) => row.id === id);
				if (!row) return '';
				const above = rows.filter((other) => other !== row).slice(0, position - 1);
				const number = thereIn(above).length + 1;
				const place = `number ${number} of ${there.length}`;
				const name = nameOf(row, label, number);
				if (_tag === 'PickedUp')
					return `${name} lifted from ${place}. The arrows move it, Enter places it, Escape puts it back.`;
				const next = above.at(-1);
				const below = next?.removed
					? `, below ${nameOf(next, label, number)}, which is removed`
					: '';
				return `${name} will go to ${place}${below}.`;
			};

			const fileLineOf = (h: HtmlWithUncomparedList, files: FileLines, row: PartRow) => {
				const number = numbers[row.id] ?? 0;
				const body = inputId(id, row.id, 'fields');
				const isRemoved = row.removed === true;
				const isOpen = row.id === open && !isRemoved && files.folded.length > 0;
				const typed = (input: string, draft: string, upload: Starts | undefined) =>
					LinesMessage.Typed({ part: row.id, input, draft, name: '', upload });
				return SortableListItem(h, h.list, {
					id: row.id,
					class: 'border-t first:border-transparent data-dragging:z-20'
				})
					.attr('data-part', row.id)
					.onMount(DragByHandle())
					.children(
						files.line(h, {
							id: inputId(id, row.id, files.input),
							body,
							row,
							held: held.get(row.id),
							number,
							last: row === there.at(-1),
							full: isFull,
							open: isOpen,
							problems: told.filter(
								({ key }) =>
									partIn(key) === row.id &&
									files.folded.some(({ field }) => field.id === inputIn(key))
							).length,
							busy,
							uploads,
							record,
							handle: !isRemoved && there.length > 1 && handleOf(h, row, number),
							inputOf: (entry, isInRow) =>
								inputOf(row, entry, lackingIn(inner, row.drafts), isInRow),
							onDid: (what) => did(row.id, what),
							onChange: typed,
							onRetried: (id) => LinesMessage.MovedUpload({ id, state: { _tag: 'Waiting' } })
						}),
						SortableListSteps(h, h.list, { ...STEPS, id: row.id, class: STEPS_CLASS }),
						partNotes(row),
						isOpen &&
							h.div
								.key('fields')
								.id(body)
								.class('@container border-t')
								.children(h.div.class(cn(GRID, 'p-4')).children(inputsOf(row, files.folded)))
					);
			};

			const lineOf = (h: HtmlWithUncomparedList, row: PartRow, index: number) => {
				if (several) return fileLineOf(h, several, row);
				const { moving, dragging } = h.list;
				const problems = told.filter(({ key }) => partIn(key) === row.id).length;
				const start = row === top ? id : undefined;
				const look = [
					row,
					numbers[row.id] ?? 0,
					there.length,
					row === there.at(-1),
					inputId(id, row.id, 'fields'),
					start,
					autofocus && row === top,
					busy,
					full,
					!held.has(row.id),
					label
				] as const;
				const isStill =
					row.id !== open &&
					problems === 0 &&
					(!moving || (dragging && moving.id !== row.id && moving.to !== index));
				if (isStill) return h.lazy(closedLine, ...look);
				return line(h, look, problems, row.id === open, [
					partNotes(row),
					row.id === open && [
						h.div.class(cn(GRID, 'p-4')).children(inputsOf(row)),
						h.div
							.class('flex gap-2 border-t px-4 py-3')
							.children(
								footButton(row, 'copy', 'Duplicate', CopyIcon),
								footButton(row, 'remove', 'Remove', Trash2Icon)
							)
					]
				]);
			};

			const about = notesFor(elsewhere, title.toLowerCase(), {
				theirs: undefined,
				mine: undefined
			});
			const isNoted = elsewhere.length > 0 || help !== undefined;
			const reason = `${id}-full`;
			const lines =
				rows.length > 0 &&
				SortableList(h, {
					props: { items: idsOf(rows), disabled: busy || there.length < 2 },
					onEmit: ({ from, to }) => LinesMessage.Sorted({ from, to }),
					view: (list) => {
						const drawn = withList(h, list);
						return h.div.children(
							SortableListContent(h, list, { class: cn(LIST, !several && FRAMED) }).children(
								rows.map((row, index) => lineOf(drawn, row, index))
							),
							SortableListStatus(h, list, saidOf)
						);
					}
				});
			return h.div
				.ref(Lines)
				.class('flex min-w-0 flex-col gap-4')
				.attrs({
					role: several ? undefined : 'group',
					'aria-label': named || several ? undefined : title,
					'aria-labelledby': named && !several ? labelOf(id) : undefined,
					'aria-describedby': isNoted && !several ? noteOf(id) : undefined
				})
				.children(
					named &&
						!several &&
						h.p
							.id(labelOf(id))
							.class(
								cn(
									'text-sm leading-snug font-medium',
									about.error !== undefined && 'text-destructive'
								)
							)
							.children(
								title,
								h.span
									.class('font-normal text-muted-foreground tabular-nums')
									.children(` ${there.length}`)
							),
					several
						? several.frame(
								h,
								{
									id,
									form,
									named,
									title,
									invalid: about.error !== undefined,
									count: there.length,
									rows: rows.length,
									busy,
									autofocus,
									onAdded: (rows, uploads) => LinesMessage.Added({ rows, uploads })
								},
								lines
							)
						: lines,
					isNoted &&
						h.div.attrs({ 'data-part': '', 'data-at': 'note' }).children(
							FieldNotes(h, {
								id,
								help,
								...about
							})
						),
					mine?.before === before &&
						h.div
							.key('mine')
							.class('flex flex-wrap items-center gap-x-3 gap-y-2')
							.children(
								h.p.class('text-sm text-muted-foreground').children('This is their order.'),
								Button(h, {
									variant: 'outline',
									size: 'sm',
									class: 'max-md:h-10',
									props: { type: 'button', disabled: busy, focusableWhenDisabled: true },
									onPress: LinesMessage.TookMine()
								})
									.id(mineId(id))
									.children('Use your order')
							),
					!several &&
						h.div.class('flex flex-wrap items-center gap-x-3 gap-y-2').children(
							Button(h, {
								variant: 'outline',
								size: 'default',
								class: 'max-md:h-10',
								props: { type: 'button', disabled: busy || isFull, focusableWhenDisabled: true },
								onPress: LinesMessage.Asked({ after: null, like: null })
							})
								.attrs({
									id: top ? undefined : id,
									'aria-describedby': isFull ? reason : undefined,
									autofocus: autofocus && !top ? '' : undefined
								})
								.children(Icon(h, PlusIcon), `Add ${noun.one}`),
							isFull && h.p.id(reason).class('text-sm text-muted-foreground').children(full)
						),
					h.p.class('sr-only').attr('role', 'status').children(said)
				);
		}
	});

	return {
		...drafts,
		total: (draft: string) => (several ? several.readOf(drafts.total(draft)) : drafts.total(draft)),
		field,
		draw: <Msg>(
			h: Html.H<Msg>,
			{ problems, ...props }: Omit<LinesProps, 'told'> & { readonly problems: readonly Problem[] },
			onChange: (draft: string, label?: string, upload?: Starts) => Msg,
			onMoved: (id: string, state: UploadState) => Msg,
			onKept: (keys: readonly string[]) => Msg
		): View.Content<Msg, ReadChoices | AsksSource> =>
			linesView(h, {
				key: own.id,
				props: { ...props, told: drafts.toldIn(problems) },
				onEmit: {
					Changed: ({ draft, label, upload }) => onChange(draft, label, upload),
					MovedUpload: ({ id, state }) => onMoved(id, state),
					Kept: ({ keys }) => onKept(keys)
				}
			}),
		show: <Msg>(
			h: Html.H<Msg>,
			{ id, named, draft, label, help, error }: ShownProps
		): View.Content<Msg, ReadChoices> => {
			const shown = field.display(h, { value: field.parse(draft), label });
			const notes = { id, help, error };
			return named
				? Field(h, { ...notes, label: title, isGroup: true }, shown)
				: h.div.class('flex min-w-0 flex-col gap-3').children(shown, FieldNotes(h, notes));
		}
	};
};
export type PartLines = ReturnType<typeof partLinesOf>;

export const linesFor = (kit: Kit, files?: FormFiles, severalFiles?: SeveralFiles) =>
	memoize((field: AnyBoundField) => partLinesOf(kit, field, files, severalFiles));
