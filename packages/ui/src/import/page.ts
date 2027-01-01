import * as ByteSize from 'effect/ByteSize';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Router, Subscription, UiSchema, type View } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { Tabs } from 'effect/ui/kit';
import {
	AlertDialog,
	Button,
	buttonClass,
	CircleAlertIcon,
	cn,
	DialogContent,
	DownloadIcon,
	FileDrop,
	FileTextIcon,
	Icon,
	Input,
	Progress,
	sizeText,
	UploadIcon,
	type FileDropParts
} from '#repo/components/internal';
import { folded, IMPORT } from '#repo/core/internal';
import type { ReadChoices } from '#repo/fields/internal';
import { blockLeaving } from '../action/block-leaving.ts';
import { untilAnswered } from '../action/run.ts';
import { warnBeforeClosing } from '../action/warn-before-closing.ts';
import { FocusIfLost } from '../focus.ts';
import { PAGE_ITSELF } from '../pages/content.ts';
import { GoingRun } from '../pages/selection.ts';
import { importTitle, type Kit } from '../pages/kit.ts';
import { HEADING, PAGE } from '../pages/parts.ts';
import { parseRoute, pathOf, type AnyRoutes } from '../pages/routes.ts';
import { timeLeft } from '../pages/run-texts.ts';
import { LateCalls } from '../resource/panel-queries.ts';
import { alreadySection } from './already-view.ts';
import {
	bookOf,
	chooseForAll,
	correct,
	correctedIn,
	groupsIn,
	leaveUnknown,
	letGo,
	matchWith,
	readWith,
	startOf,
	summaryOf,
	tick,
	treat,
	type Book,
	type Entered,
	type Group,
	type Row,
	type Treatment
} from './book.ts';
import { checked, isLost, type Step } from './checking.ts';
import {
	columnsTable,
	foldedText,
	goingText,
	hasIds,
	leaveAllButton,
	openText,
	shownColumns
} from './columns-view.ts';
import type { Way } from './columns.ts';
import { exampleOf, type Example } from './example.ts';
import { counted, listed, number, said, sectionOf, SIDES, verdictOf } from './frame.ts';
import { saveCorrected, saveExample, saveWrong } from './import-file.ts';
import {
	linesOf,
	MOST_BYTES,
	MOST_COLUMNS,
	MOST_ROWS,
	opened,
	whyRefused,
	type Opened
} from './opened.ts';
import { linesIn } from './read.ts';
import {
	choicesView,
	FIRST_GOOD,
	goodRows,
	MORE,
	textsIn,
	wrongRows,
	type GroupOn
} from './rows-view.ts';
import { isIn, openThings, takesOf, type Takes } from './takes.ts';

const opaque = <A>() => Schema.Json as unknown as Schema.Codec<A, unknown>;

const Stage = Schema.Literals(['start', 'reading', 'sign', 'columns', 'checking', 'checked']);
const Refused = Schema.Struct({ name: Schema.String, reason: Schema.String });

const Model = Schema.Struct({
	stage: Stage,
	file: Schema.NullOr(Schema.instanceOf(File)),
	refused: Schema.NullOr(Refused),
	opened: opaque<Opened | null>(),
	sign: Schema.NullOr(Schema.String),
	book: opaque<Book | null>(),
	version: Schema.Int,
	turn: Schema.Int,
	pace: Schema.NullOr(Schema.Struct({ at: Schema.Number, settled: Schema.Int })),
	at: Schema.Number,
	trouble: Schema.NullOr(Schema.Literals(['right', 'unanswered'])),
	tab: Schema.Literals(['wrong', 'good']),
	shown: Schema.Record(Schema.String, Schema.Int),
	sought: Schema.String,
	changing: Schema.NullOr(Schema.String),
	starting: Schema.Literals(['no', 'sending', 'unanswered', 'refused']),
	leaving: Schema.NullOr(
		Schema.Struct({
			attempt: Schema.NullOr(Router.Attempt),
			file: Schema.NullOr(Schema.instanceOf(File))
		})
	),
	free: Schema.Boolean,
	phone: Schema.Boolean
});
type Model = typeof Model.Type;

const START: Model = {
	stage: 'start',
	file: null,
	refused: null,
	opened: null,
	sign: null,
	book: null,
	version: 0,
	turn: 0,
	pace: null,
	at: 0,
	trouble: null,
	tab: 'wrong',
	shown: {},
	sought: '',
	changing: null,
	starting: 'no',
	leaving: null,
	free: false,
	phone: false
};

const Message = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	ChoseFile: { file: Schema.NullOr(Schema.instanceOf(File)), refused: Schema.NullOr(Refused) },
	PressedExample: {},
	Opened: { opened: opaque<Opened>() },
	ChoseSign: { sign: Schema.String },
	Refused: { reason: Schema.String },
	Read: { book: opaque<Book>() },
	Matched: { at: Schema.Int, target: Schema.NullOr(Schema.Int) },
	ChoseWay: { at: Schema.Int, way: opaque<Way>() },
	LeftUnknown: {},
	PressedCheck: {},
	PressedChange: {},
	Stepped: { step: opaque<Step>(), at: Schema.Number },
	PressedAgain: {},
	PressedCancel: {},
	ChoseTab: { tab: Schema.Literals(['wrong', 'good']) },
	ShowedMore: { key: Schema.String, first: Schema.Int },
	Sought: { text: Schema.String },
	Corrected: { group: opaque<Group>(), row: opaque<Row>(), entered: opaque<Entered>() },
	ChoseForAll: {
		choice: opaque<Parameters<typeof chooseForAll>[1]>(),
		entered: opaque<Entered>()
	},
	Treated: { way: opaque<Treatment>() },
	Ticked: { field: Schema.String, isTicked: Schema.Boolean },
	PressedChangeChoice: { key: Schema.String },
	SavedWrong: {},
	SavedCorrected: {},
	PressedImport: {},
	AnsweredStart: { answer: Schema.Literals(['started', 'unanswered', 'refused']) },
	StoppedLeaving: { attempt: Schema.NullOr(Router.Attempt) },
	ClickedKeep: {},
	ClickedDiscard: {}
});
type Message = typeof Message.Type;

const Events = UiSchema.TaggedEnum({
	Started: { run: GoingRun }
});

const FILE = 'import-file';
const ACCEPT = ['.csv', 'text/csv'];
const FEW_TO_SEEK = 10;
const MOST_GROUPS = 20;
const TILE =
	'grid size-10 shrink-0 place-content-center rounded-sm border bg-muted text-muted-foreground';
const LIT = {
	idle: 'border-dashed border-foreground/24',
	takes: 'border-ring ring-3 ring-ring/50',
	over: 'border-primary bg-muted ring-1 ring-primary',
	refuses: 'bg-muted/50'
};
const TALL = 'max-md:h-10';

const SIGNS: { readonly [sign in string]?: string } = {
	',': 'A comma',
	';': 'A semicolon',
	'\t': 'A tab',
	'|': 'A bar'
};

const hasCorrections = ({ book }: Model) =>
	book !== null && (correctedIn(book).length > 0 || book.choices.length > 0);

export const importPageOf = (kit: Kit, routes: AnyRoutes) => {
	const { noun } = kit;
	const { resourceName, imports } = kit.whole;
	const Heading = Html.ref('ImportHeading', 'h1');
	const listName = pathOf(resourceName).slice(1);
	const examples = new Map<string, { readonly takes: Takes; readonly example: Example }>();
	const takesFor = (person: string) => {
		const known = examples.get(person);
		if (known) return known;
		const takes = takesOf(kit, person);
		const made = { takes, example: exampleOf(takes) };
		examples.set(person, made);
		return made;
	};

	const reading = (person: string, { file, opened: known, sign }: Model) =>
		Effect.gen(function* () {
			if (!file) return Message.PressedCancel();
			const read = known ?? (yield* opened(file, resourceName));
			const [first = '', ...others] = read.signs;
			if (sign === null && others.length > 0) return Message.Opened({ opened: read });
			const lines = yield* linesOf(read, sign ?? first);
			return Message.Read({ book: yield* bookOf(read, takesFor(person).takes, lines) });
		}).pipe(
			Effect.catchTag('FileUnfit', ({ reason }) => Effect.succeed(Message.Refused({ reason })))
		);

	const checking = (book: Book) =>
		Stream.unwrap(
			Effect.map(LateCalls, ({ imports, whileSignedIn }) =>
				checked(book, (rows) =>
					imports
						? whileSignedIn(imports.check(resourceName, rows))
						: Effect.fail({ _tag: 'Unknown' })
				)
			)
		).pipe(Stream.map((step) => Message.Stepped({ step, at: Date.now() })));

	const started = Effect.fnUntraced(function* (book: Book) {
		const calls = yield* LateCalls;
		if (!calls.imports || !imports) return 'refused' as const;
		const { id, existing, parts } = startOf(book);
		const sent = yield* Effect.result(
			calls.whileSignedIn(
				untilAnswered(
					calls.imports.start(imports.command, {
						id,
						file: book.opened.name,
						columns: book.heads,
						rows: parts.good,
						parts: parts.count,
						existing
					})
				)
			)
		);
		if (Result.isSuccess(sent)) return 'started' as const;
		return isLost(sent.failure) ? ('unanswered' as const) : ('refused' as const);
	});

	const Save = Command.make(
		'SaveImportFile',
		{ args: { book: opaque<Book>(), what: Schema.Literals(['wrong', 'corrected']) } },
		({ book, what }) => (what === 'wrong' ? saveWrong(book) : saveCorrected(book))
	);
	const SaveExample = Command.make(
		'SaveExample',
		{ args: { person: Schema.String } },
		({ person }) => saveExample(`${listName}-example.csv`, takesFor(person).example)
	);

	const findText = (person: string) => {
		const { by } = takesFor(person).takes;
		const names = by === undefined ? ['ID'] : ['ID', kit.field(by).title];
		const [either, finds] = [names.join(' or its '), names.join(' or the ')];
		if (!kit.mayChange(person))
			return `A row with the ${finds} of a ${noun.one} that exists will stay out.`;
		return kit.mayExport(person)
			? `To change ${noun.other} that exist, export them from the list and import the file again. The ${finds} will find each one.`
			: `To change a ${noun.one} that exists, give its row its ${either}.`;
	};

	return Html.component({
		name: `${resourceName}Import`,
		props: Schema.Struct({ person: Schema.String }),
		model: Model,
		message: Message,
		events: Events,
		restore: false
	}).make({
		init: () => START,
		update: ($, message) => {
			const { model } = $;
			const { book } = model;
			const changed = (next: Partial<Model> = {}): Model => ({
				...model,
				starting: 'no',
				version: model.version + 1,
				...next
			});
			const toCheck = (next: Partial<Model> = {}) =>
				changed({ turn: model.turn + 1, trouble: null, ...next });
			const opening = (file: File) =>
				$.set({
					...START,
					phone: model.phone,
					turn: model.turn + 1,
					stage: 'reading' as const,
					file
				});
			const leave = ({ attempt, file }: NonNullable<Model['leaving']>) => {
				if (file) return opening(file);
				const left = $.set({ ...model, leaving: null, free: true });
				return attempt
					? left.run(Router.Retry.make({ attempt }).pipe(Command.asNoop))
					: $.set({ ...START, phone: model.phone, turn: model.turn + 1 });
			};
			return Message.match(message, {
				ChangedPhone: ({ phone }) => ({ ...model, phone }),
				ChoseFile: ({ file, refused }) => {
					if (!file) return $.set({ ...model, refused });
					if (hasCorrections(model)) return $.set({ ...model, leaving: { attempt: null, file } });
					return opening(file);
				},
				PressedExample: () =>
					$.run(SaveExample.make({ person: $.props.person }).pipe(Command.asNoop)),
				Opened: ({ opened }) => ({ ...model, stage: 'sign' as const, opened }),
				ChoseSign: ({ sign }) => ({
					...model,
					sign,
					stage: 'reading' as const,
					turn: model.turn + 1
				}),
				Refused: ({ reason }) => ({
					...START,
					phone: model.phone,
					turn: model.turn,
					refused: { name: model.file?.name ?? '', reason }
				}),
				Read: ({ book }) =>
					$.set({ ...changed(), stage: 'columns' as const, book, opened: null, file: null }).run(
						FocusIfLost.make({ ref: Heading }).pipe(Command.asNoop)
					),
				Matched: ({ at, target }) => {
					if (!book) return model;
					matchWith(book, at, target === null ? undefined : book.takes.targets[target]);
					return changed();
				},
				ChoseWay: ({ at, way }) => {
					if (!book) return model;
					readWith(book, at, way);
					return changed();
				},
				LeftUnknown: () => {
					if (!book) return model;
					leaveUnknown(book);
					return changed();
				},
				PressedCheck: () => {
					if (!book) return model;
					return toCheck({
						stage: book.open.size > 0 ? 'checking' : 'checked',
						tab: 'wrong',
						shown: {},
						pace: null
					});
				},
				PressedChange: () => ({ ...model, stage: 'columns' as const, trouble: null }),
				Stepped: ({ step, at }) => {
					if ('trouble' in step) return changed({ trouble: step.trouble });
					if (!book) return model;
					if (step.left > 0) {
						const settled = book.rows.length - step.left;
						return changed({ at, pace: model.pace ?? { at, settled } });
					}
					const isFirst = model.stage === 'checking';
					const tab = isFirst ? (summaryOf(book).wrong > 0 ? 'wrong' : 'good') : model.tab;
					return changed({ stage: 'checked', tab });
				},
				PressedAgain: () => toCheck(),
				PressedCancel: () => {
					if (model.stage === 'checking')
						return { ...model, stage: 'columns' as const, trouble: null, turn: model.turn + 1 };
					return { ...START, phone: model.phone, turn: model.turn + 1 };
				},
				ChoseTab: ({ tab }) => {
					if (book) letGo(book);
					return changed({ tab });
				},
				ShowedMore: ({ key, first }) => ({
					...model,
					shown: { ...model.shown, [key]: first + MORE }
				}),
				Sought: ({ text }) => ({ ...model, sought: text }),
				Corrected: ({ group, row, entered }) => {
					if (!book) return model;
					correct(book, group, row, entered);
					return toCheck();
				},
				ChoseForAll: ({ choice, entered }) => {
					if (!book) return model;
					chooseForAll(book, choice, entered);
					return $.set(toCheck({ changing: null })).run(
						FocusIfLost.make({ ref: Heading }).pipe(Command.asNoop)
					);
				},
				Treated: ({ way }) => {
					if (!book) return model;
					treat(book, way);
					return toCheck({ shown: {}, tab: summaryOf(book).wrong > 0 ? 'wrong' : 'good' });
				},
				Ticked: ({ field, isTicked }) => {
					if (!book) return model;
					tick(book, field, isTicked);
					return toCheck();
				},
				PressedChangeChoice: ({ key }) => ({ ...model, changing: key }),
				SavedWrong: () =>
					book ? $.run(Save.make({ book, what: 'wrong' }).pipe(Command.asNoop)) : model,
				SavedCorrected: () =>
					book ? $.run(Save.make({ book, what: 'corrected' }).pipe(Command.asNoop)) : model,
				PressedImport: () => {
					if (!book || model.starting === 'sending' || book.open.size > 0) return model;
					return { ...model, starting: 'sending' as const };
				},
				AnsweredStart: ({ answer }) => {
					if (!book) return model;
					if (answer !== 'started') return { ...model, starting: answer };
					const { id, parts } = startOf(book);
					return $.set({ ...model, free: true })
						.emit(
							Events.Started({
								run: {
									id,
									resource: resourceName,
									action: IMPORT,
									opener: PAGE_ITSELF,
									page: kit.listHref,
									count: parts.good,
									ids: null,
									parts
								}
							})
						)
						.run(Router.push(routes, parseRoute(routes, kit.listHref)).pipe(Command.asNoop));
				},
				StoppedLeaving: ({ attempt }) => ({ ...model, leaving: { attempt, file: null } }),
				ClickedKeep: () => ({ ...model, leaving: null }),
				ClickedDiscard: () => leave(model.leaving ?? { attempt: null, file: null })
			});
		},
		subscriptions: ({ model, props: { person } }) => {
			const { stage, turn, book, trouble, free } = model;
			const checks =
				(stage === 'checking' || stage === 'checked') &&
				trouble === null &&
				book !== null &&
				(stage === 'checking' || book.open.size > 0);
			const isKept = !free && hasCorrections(model);
			return [
				HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
					Message.ChangedPhone({ phone })
				),
				stage === 'reading' &&
					Subscription.make('read', turn, () => Stream.fromEffect(reading(person, model))),
				checks && Subscription.make('check', turn, () => checking(book)),
				book &&
					model.starting === 'sending' &&
					Subscription.make('start', model.version, () =>
						Stream.fromEffect(
							Effect.map(started(book), (answer) => Message.AnsweredStart({ answer }))
						)
					),
				isKept && warnBeforeClosing,
				isKept && blockLeaving((attempt) => Message.StoppedLeaving({ attempt }))
			];
		},
		view: (h, model) => {
			const { person } = h.props;
			const { stage, book, trouble, refused, starting } = model;
			const { example } = takesFor(person);
			const summary = book && stage === 'checked' ? summaryOf(book) : undefined;
			const cancelLink = () =>
				h.a
					.key('cancel')
					.class(cn(buttonClass({ variant: 'outline', size: 'default' }), TALL, 'max-md:flex-1'))
					.attr('href', kit.listHref)
					.children('Cancel');
			const cancelButton = () =>
				Button(h, {
					variant: 'outline',
					size: 'default',
					class: cn(TALL, 'max-md:flex-1'),
					onPress: Message.PressedCancel()
				})
					.key('cancel')
					.children('Cancel');
			const go = (text: string, onPress: Message, closed: boolean) =>
				Button(h, {
					variant: 'default',
					size: 'default',
					class: cn(TALL, 'max-md:flex-1'),
					props: { disabled: closed, focusableWhenDisabled: true },
					onPress
				})
					.key('go')
					.attr('aria-describedby', 'import-foot')
					.children(text);
			const footer = (
				text: View.Children<Message, never>,
				...buttons: ReadonlyArray<View.Input<Message>>
			) =>
				h.div
					.key('footer')
					.attr('data-slot', 'footer')
					.class(
						cn(
							SIDES,
							'sticky bottom-0 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))] py-4'
						)
					)
					.children(
						h.div
							.id('import-foot')
							.class('min-w-0 flex-1 text-pretty text-muted-foreground max-md:basis-full')
							.children(...text),
						h.div.class('flex gap-2 max-md:basis-full').children(...buttons)
					);
			const alert = (
				key: string,
				title: string,
				text: string,
				...ways: View.Children<Message, never>
			) =>
				h.div
					.key(key)
					.class('flex flex-wrap items-center gap-x-3 gap-y-2')
					.attr('role', 'alert')
					.children(
						h.p
							.class('flex min-w-0 gap-2 text-pretty')
							.children(
								Icon(h, CircleAlertIcon, 'mt-0.5 size-4 shrink-0 text-destructive'),
								h.span
									.class('min-w-0 wrap-anywhere')
									.children(h.span.class('font-medium text-foreground').children(title), ` ${text}`)
							),
						...ways
					);
			const troubleNote = () =>
				trouble === 'right'
					? alert('trouble', 'You may no longer import.', 'Nothing was written.')
					: alert(
							'trouble',
							'The server gives no answer.',
							'Nothing is written yet.',
							Button(h, {
								variant: 'outline',
								size: 'sm',
								class: TALL,
								onPress: Message.PressedAgain()
							}).children('Try again')
						);

			const startSections = ({ trigger, lit }: FileDropParts<Message>) => [
				sectionOf(
					h,
					{ key: 'file', id: `${FILE}-label`, title: 'File' },
					h.div
						.class(
							cn(
								'grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-3 rounded-md border p-3 md:grid-cols-[2.5rem_minmax(0,1fr)_auto]',
								LIT[lit]
							)
						)
						.children(
							h.span.class(TILE).children(Icon(h, UploadIcon, 'size-4')),
							h.div
								.class('min-w-0')
								.children(
									...said(
										h,
										stage === 'reading'
											? `Reading ${model.file?.name ?? 'the file'}`
											: lit === 'over'
												? 'Drop to read it'
												: lit === 'refuses'
													? 'This takes a CSV file'
													: 'Drop the file here',
										`CSV, up to ${sizeText(MOST_BYTES)}, ${number(MOST_ROWS)} rows and ${MOST_COLUMNS} columns.`
									)
								),
							h.div.class('grid max-md:col-span-2').children(
								stage === 'reading'
									? cancelButton()
									: trigger(
											Button(h, {
												variant: 'default',
												size: 'default',
												class: TALL
											})
										)
											.key('choose')
											.children('Choose file')
							)
						),
					refused &&
						h.div
							.key('refused')
							.class('pt-3')
							.children(alert('refused', `${refused.name}.`, refused.reason)),
					h.p
						.class('pt-3 text-pretty text-muted-foreground')
						.children(
							'In Excel, Numbers or Google Sheets, save the sheet as CSV first. Nothing will be written before you press Import.'
						)
				),
				h.div.key('example-line').class('border-t'),
				sectionOf(
					h,
					{ key: 'example', title: 'Example' },
					h.div
						.class(
							'grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-3 rounded-md border p-3 md:grid-cols-[2.5rem_minmax(0,1fr)_auto]'
						)
						.children(
							h.span.class(TILE).children(Icon(h, FileTextIcon, 'size-4')),
							h.div
								.class('min-w-0')
								.children(
									...said(
										h,
										`${listName}-example.csv`,
										`The ${counted(example.heads.length, 'column')} and one row to copy.${
											example.needed.length === 0
												? ''
												: ` ${listed(example.needed)} ${example.needed.length === 1 ? 'has' : 'have'} to be filled.`
										}`
									)
								),
							Button(h, {
								variant: 'outline',
								size: 'default',
								class: cn(TALL, 'max-md:col-span-2'),
								onPress: Message.PressedExample()
							})
								.attr('aria-label', `Download ${listName}-example.csv`)
								.children(Icon(h, DownloadIcon), 'Download')
						),
					example.choices.length > 0 &&
						h.dl
							.class('pt-3 text-pretty text-muted-foreground')
							.children(
								example.choices.map(({ title, words }) =>
									h.div.children(
										h.dt.class('inline text-foreground').children(`${title}: `),
										h.dd.class('inline').children(words.join(', '))
									)
								)
							),
					h.p.class('pt-3 text-pretty text-muted-foreground').children(findText(person))
				)
			];

			const signSection = ({ text, signs }: Opened) =>
				sectionOf(
					h,
					{ key: 'sign', title: 'Columns' },
					verdictOf(h, 'What stands between two cells?'),
					h.p
						.class('pb-3 text-pretty text-muted-foreground')
						.children('The file can be read in several ways.'),
					h.div.children(
						...signs.map((sign) => {
							const cells = linesIn(text, sign, 1).lines[0]?.cells ?? [];
							return h.div
								.key(sign)
								.class('flex flex-wrap items-center gap-x-4 gap-y-1 border-t py-2')
								.children(
									Button(h, {
										variant: 'outline',
										size: 'default',
										class: TALL,
										onPress: Message.ChoseSign({ sign })
									}).children(SIGNS[sign] ?? sign),
									h.p
										.class('min-w-0 flex-1 truncate text-muted-foreground')
										.children(`${counted(cells.length, 'column')}: ${cells.join(' | ')}`)
								);
						})
					)
				);

			const columnsSection = (book: Book) => {
				const { columns } = book;
				const shown = shownColumns(book);
				const unknown = columns.filter(({ stands }) => stands._tag === 'Unknown').length;
				if (stage === 'columns') {
					const found = shown.filter(({ target }) => target !== undefined).length;
					const all = counted(shown.length, 'column');
					return sectionOf(
						h,
						{
							key: 'columns',
							title: 'Columns',
							...(unknown > 1 && {
								action: leaveAllButton(h, unknown, Message.LeftUnknown()) || undefined
							})
						},
						...said(
							h,
							unknown === 0
								? found === shown.length
									? 'Every column has its field'
									: goingText(book)
								: `${number(found)} of ${all} found ${found === 1 ? 'its' : 'their'} field`,
							`${book.rows.length === 1 ? 'The row' : `${['Two', 'Three', 'Four', 'Five'][Math.min(book.rows.length, 5) - 2]} rows`} of the file as an example.`
						)
					);
				}
				return sectionOf(
					h,
					{
						key: 'columns',
						title: 'Columns',
						action: Button(h, {
							variant: 'outline',
							size: 'default',
							class: TALL,
							onPress: Message.PressedChange()
						})
							.attr('aria-label', 'Change the columns')
							.children('Change')
					},
					...said(h, goingText(book), foldedText(book))
				);
			};

			const rows = book?.rows.length ?? 0;
			const columnsFoot = (book: Book) => {
				const isOnlyNew = hasIds(book.columns);
				const undone = isOnlyNew
					? book.columns.filter(({ stands: { _tag } }) => ['Unknown', 'Undecided'].includes(_tag))
							.length
					: openThings(book.takes, book.columns);
				const isEmpty = !book.columns.some(isIn);
				const isClosed = undone > 0 || isEmpty;
				return footer(
					undone > 0
						? [
								h.span
									.class('font-medium text-foreground')
									.children(
										`${undone === 1 ? '1 thing is' : `${number(undone)} things are`} open.`
									),
								` ${openText(book)}.`
							]
						: [
								isEmpty
									? 'Choose a field for at least one column.'
									: 'The check will write nothing.'
							],
					cancelLink(),
					go(`Check ${counted(rows, 'row')}`, Message.PressedCheck(), isClosed)
				);
			};

			const checkingSection = (book: Book) => {
				const done = rows - book.open.size;
				const title = `Checking ${counted(rows, 'row')}`;
				const text = `${number(done)} of ${counted(rows, 'row')}`;
				return sectionOf(
					h,
					{ key: 'check', title: 'Check' },
					...said(h, title, 'Nothing is written yet.'),
					trouble
						? h.div.key('trouble').class('pt-3').children(troubleNote())
						: h.div
								.key('progress')
								.class('pt-3')
								.children(
									Progress(h, { label: title, value: done, max: rows, text }),
									h.p
										.class('mt-1.5 flex flex-wrap justify-between gap-x-3 tabular-nums')
										.children(
											h.span.children(text),
											h.span
												.class('text-muted-foreground')
												.children(timeLeft({ done, total: rows }, model.pace, model.at))
										)
								)
				);
			};

			const verdict = () => {
				if (!summary) return '';
				const { good, wrong } = summary;
				const count = good.length;
				if (wrong === 0 && count > 0)
					return count === 1 ? 'The row is good' : `All ${number(count)} rows are good`;
				if (count + wrong === 0) return 'No row is new';
				const isAre = (of: number) => (of === 1 ? 'is' : 'are');
				return count === 0
					? `${counted(wrong, 'row')} ${isAre(wrong)} not good`
					: `${counted(count, 'row')} ${isAre(count)} good, ${number(wrong)} ${isAre(wrong)} not`;
			};

			const tabsOf = (book: Book) => {
				if (!summary) return false;
				const { wrong, good, faultsOf } = summary;
				const seen = { book, kit, faultsOf };
				const groups = groupsIn(book);
				const hasWrong = groups.length > 0;
				const tab = hasWrong ? model.tab : 'good';
				const sought = folded(model.sought).trim();
				const textsOf = textsIn(book, kit);
				const isSought = (row: Row) => textsOf(row).some((text) => text.includes(sought));
				const found =
					sought === ''
						? groups
						: groups.flatMap((group) => {
								const rows = group.rows.filter(isSought);
								return rows.length > 0 ? [{ ...group, rows }] : [];
							});
				const most = model.shown['groups'] ?? MOST_GROUPS;
				const on: GroupOn<Message> = {
					Corrected: Message.Corrected,
					ChoseForAll: Message.ChoseForAll,
					ShowedMore: Message.ShowedMore
				};
				const { by } = book.takes;
				const what = [kit.field(kit.resource.title).title, ...(by ? [kit.field(by).title] : [])];
				const nothingHere = (text: string) =>
					h.p.key('none').class(cn('border-t py-4 text-muted-foreground', SIDES)).children(text);
				const wrongView = () => [
					choicesView(h, seen, {
						changing: model.changing,
						onChange: (key) => Message.PressedChangeChoice({ key }),
						onChoose: Message.ChoseForAll
					}),
					(wrong > FEW_TO_SEEK || sought !== '') &&
						h.div
							.key('seek')
							.class(cn('border-t py-3', SIDES))
							.children(
								Input(h, {
									class: cn(TALL, 'md:w-89'),
									props: {},
									onUpdate: ({ value }) => Message.Sought({ text: value })
								}).attrs({
									type: 'search',
									'aria-label': 'Find a wrong row',
									placeholder: `Find by ${[...new Set(what)].map((word) => (word.toLowerCase() === 'name' ? 'name' : word)).join(', ')} or line`
								})
							),
					sought !== '' && found.length === 0
						? nothingHere('No wrong row fits.')
						: wrongRows(h, seen, { groups: found.slice(0, most), shown: model.shown, on }),
					found.length > most &&
						h.div
							.key('groups')
							.class(cn('border-t py-2', SIDES))
							.children(
								Button(h, {
									variant: 'ghost',
									size: 'sm',
									class: cn(TALL, '-ml-2.75'),
									onPress: Message.ShowedMore({ key: 'groups', first: most })
								}).children(`Show ${number(found.length - most)} more reasons`)
							)
				];
				const goodView = () =>
					goodRows(h, seen, {
						rows: good,
						shown: model.shown['good'] ?? FIRST_GOOD,
						onMore: Message.ShowedMore({
							key: 'good',
							first: model.shown['good'] ?? FIRST_GOOD
						})
					});
				if (!hasWrong)
					return h.div.key('rows').children(
						choicesView(h, seen, {
							changing: model.changing,
							onChange: (key) => Message.PressedChangeChoice({ key }),
							onChoose: Message.ChoseForAll
						}),
						good.length > 0 && goodView()
					);
				return Tabs(h, {
					key: 'rows',
					props: { value: tab, tabs: [{ value: 'wrong' }, { value: 'good' }] },
					onEmit: {
						Selected: ({ value }) => Message.ChoseTab({ tab: value === 'good' ? 'good' : 'wrong' })
					},
					view: (tabs) => {
						const trigger = (value: 'wrong' | 'good', text: string, count: number) =>
							tabs
								.tab({
									element: h.button.class(
										cn(
											'-mb-px flex h-11 items-center gap-1.5 border-b-2 font-medium text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset data-active:text-foreground',
											tab === value ? 'border-primary' : 'border-transparent'
										)
									),
									value
								})
								.children(text, h.span.class('font-normal tabular-nums').children(number(count)));
						return tabs.root(h.div).children(
							tabs
								.list(h.div.class(cn('flex gap-6', SIDES)))
								.attr('aria-label', 'Rows of the file')
								.children(
									trigger('wrong', 'To correct', wrong),
									trigger('good', 'Good', good.length)
								),
							tabs
								.panel({ element: h.div.class('outline-hidden'), value: tab })
								?.children(
									...(tab === 'wrong'
										? wrongView()
										: [good.length > 0 ? goodView() : nothingHere('No row is good yet.')])
								)
						);
					}
				});
			};

			const filesSection = (book: Book) => {
				if (!summary) return false;
				const { wrong } = summary;
				const corrected = correctedIn(book).length;
				if (wrong === 0 && corrected === 0) return false;
				const [choice] = book.choices;
				const save = (text: string, onPress: Message) =>
					Button(h, {
						variant: 'outline',
						size: 'default',
						class: cn(TALL, 'max-md:basis-full'),
						onPress
					})
						.key(text.includes('corrected') ? 'corrected' : 'wrong')
						.children(Icon(h, DownloadIcon), text);
				return h.div
					.key('files')
					.class(cn('flex flex-wrap items-center gap-x-4 gap-y-2 border-t py-4', SIDES))
					.children(
						wrong > 0 &&
							save(
								wrong === 1 ? 'Save the wrong row' : `Save the ${number(wrong)} wrong rows`,
								Message.SavedWrong()
							),
						corrected > 0 &&
							save(
								corrected === 1
									? 'Save the corrected row'
									: `Save the ${number(corrected)} corrected rows`,
								Message.SavedCorrected()
							),
						h.p
							.class('text-pretty text-muted-foreground')
							.children(
								corrected === 0
									? 'It has your columns, and the reason behind each row.'
									: choice && choice.from.trim() !== ''
										? `Your own file still says ${choice.from}.`
										: 'Your own file still has the old cells.'
							)
					);
			};

			const checkedFoot = (book: Book) => {
				if (!summary) return false;
				const { counts, wrong } = summary;
				const going = counts.new + counts.change;
				const stay = counts.same + counts.there;
				const isBusy = book.open.size > 0;
				const isOne = counts.new === 1;
				const sentence = `${counted(counts.new, noun.one, noun.other)} ${isOne ? 'is' : 'are'} new, ${number(counts.change)} will change, and ${number(stay)} will stay as ${stay === 1 ? 'it is' : 'they are'}.`;
				const out =
					wrong === 0
						? ''
						: going === 0
							? ` The ${wrong === 1 ? 'wrong row' : `${number(wrong)} wrong rows`} will stay out.`
							: ` The ${wrong === 1 ? 'wrong row' : `${number(wrong)} wrong rows`} will stay out, and ${wrong === 1 ? 'its' : 'their'} file will wait in Your actions for 7 days.`;
				const note = trouble
					? troubleNote()
					: starting === 'unanswered'
						? alert(
								'start',
								'The server gives no answer.',
								'You can press the button again, it will count once.'
							)
						: starting === 'refused'
							? alert('start', 'The server did not start the import.', 'You may no longer import.')
							: isBusy
								? h.p.key('busy').children(`Checking ${counted(book.open.size, 'row')} again.`)
								: h.p.key('sentence').children(sentence, out);
				const text = starting === 'sending' ? 'Starting' : `Import ${counted(going, 'row')}`;
				return footer(
					[note],
					cancelLink(),
					go(text, Message.PressedImport(), going === 0 || isBusy || starting === 'sending')
				);
			};

			const fileSection = (book: Book | null, name: string, size: number) => {
				const about = book
					? `${counted(rows, 'row')}, ${counted(book.heads.length, 'column')}, ${sizeText(size)}`
					: sizeText(size);
				return ({ trigger, lit }: FileDropParts<Message>) => [
					h.div
						.key('file-box')
						.class(cn('rounded-t-md', lit === 'over' && 'bg-muted'))
						.children(
							sectionOf(
								h,
								{
									key: 'file',
									id: `${FILE}-label`,
									title: 'File',
									action: trigger(Button(h, { variant: 'outline', size: 'default', class: TALL }))
										.key('other')
										.children('Other file')
								},
								...said(h, name, about),
								refused &&
									h.div
										.key('refused')
										.class('pt-2')
										.children(alert('refused', `${refused.name}.`, refused.reason))
							)
						)
				];
			};

			const status =
				stage === 'reading'
					? 'Reading the file.'
					: stage === 'columns' && book
						? `${counted(rows, 'row')} read. ${openText(book) || 'Every column has its field'}.`
						: stage === 'checking'
							? trouble
								? ''
								: 'Checking.'
							: summary && book?.open.size === 0
								? `${verdict()}.`
								: '';
			const held = stage === 'sign' ? model.opened : null;

			const body = (): View.Children<Message, ReadChoices> => {
				const line = (key: string) => h.div.key(`${key}-line`).class('border-t');
				if (held)
					return [
						line('sign'),
						signSection(held),
						footer(['Nothing is written yet.'], cancelButton())
					];
				if (!book) return [];
				const head = [line('columns'), columnsSection(book)];
				if (stage === 'columns')
					return [
						...head,
						columnsTable(h, {
							book,
							kit,
							phone: model.phone,
							on: { Matched: Message.Matched, Chose: Message.ChoseWay }
						}),
						columnsFoot(book)
					];
				if (stage === 'checking')
					return [
						...head,
						line('check'),
						checkingSection(book),
						footer(
							['You can start when every row is checked.'],
							cancelButton(),
							go(`Import ${counted(rows, 'row')}`, Message.PressedImport(), true)
						)
					];
				return [
					...head,
					...(summary && summary.already.met + summary.already.asNew > 0
						? [
								line('already'),
								alreadySection(h, {
									book,
									summary,
									noun,
									mayChange: kit.mayChange(person),
									onTreat: (way) => Message.Treated({ way }),
									onTick: Message.Ticked
								})
							]
						: []),
					line('check'),
					sectionOf(h, { key: 'check', title: 'Check' }, verdictOf(h, verdict())),
					tabsOf(book),
					filesSection(book),
					checkedFoot(book)
				];
			};

			return h.div.class(PAGE).children(
				h.h1.ref(Heading).class(HEADING).attr('tabindex', '-1').children(importTitle(kit)),
				h.p.key('status').class('sr-only').attr('role', 'status').children(status),
				h.div
					.key('card')
					.class('overflow-clip rounded-md border')
					.children(
						FileDrop(h, {
							id: FILE,
							noun: 'file',
							accept: ACCEPT,
							maxSize: ByteSize.bytes(MOST_BYTES),
							disabled: stage === 'reading' || starting === 'sending',
							look: book
								? fileSection(book, book.opened.name, book.opened.size)
								: held
									? fileSection(null, held.name, held.size)
									: startSections,
							onChoose: ({ files: [file], refused: [other] }) =>
								Message.ChoseFile({
									file: file ?? null,
									refused:
										file || !other
											? null
											: {
													name: other.file.name,
													reason: whyRefused(other.file, other.reason)
												}
								})
						}),
						...body()
					),
				AlertDialog(h, {
					key: 'discard',
					props: { open: model.leaving !== null, forceRenderBackdrop: true },
					onEmit: {
						RequestedOpen: () => undefined,
						RequestedClose: () => Message.ClickedKeep(),
						Settled: () => undefined
					},
					view: (question) =>
						DialogContent(h, question, { shape: 'dialog', class: 'gap-6 p-6' }).children(
							h.div
								.class('flex flex-col gap-2')
								.children(
									question
										.title(h.h2.class('text-base font-medium'))
										.children('Discard your corrections?'),
									question
										.description(h.p.class('text-pretty text-muted-foreground'))
										.children('They are on this page alone. Your file will stay as it is.')
								),
							h.div.class('flex flex-wrap-reverse justify-end gap-2 max-md:*:flex-1').children(
								Button(h, {
									variant: 'outline',
									size: 'default',
									element: question.initialFocus(question.close(h.button))
								}).children('Keep correcting'),
								Button(h, {
									variant: 'destructive',
									size: 'default',
									onPress: Message.ClickedDiscard()
								}).children('Discard')
							)
						)
				})
			);
		}
	});
};
