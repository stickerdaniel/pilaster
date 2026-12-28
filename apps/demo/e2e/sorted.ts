import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { BrowserHost, Html } from 'effect/ui/html';
import {
	Button,
	Input,
	SortableList,
	SortableListContent,
	SortableListHandle,
	SortableListItem,
	SortableListStatus,
	SortableListSteps
} from '#repo/components';
import '../src/app.css';

const { matches: isDark } = window.matchMedia('(prefers-color-scheme: dark)');
document.documentElement.classList.toggle('dark', isDark);
await Promise.allSettled([document.fonts.load('1em Geist')]);

const NAMES = [
	'Harbour at night',
	'Floor plan',
	'House rules',
	'Keys and alarm',
	'Workshop',
	'Kitchen',
	'Reading room',
	'Roof terrace',
	'Bicycle cellar',
	'Meeting room',
	'Darkroom',
	'Front door'
];
const DETAILS = ['2400 x 1600, 1.9 MB', 'PDF, 240 KB\nFor visitors', '1200 x 1200, 0.8 MB'];

const nameOf = (index: number) => {
	const round = Math.floor(index / NAMES.length);
	return `${NAMES[index % NAMES.length]}${round === 0 ? '' : ` ${round + 1}`}`;
};

const count = Number(new URLSearchParams(location.search).get('rows') ?? 8);
const Row = Schema.Struct({ id: Schema.String, detail: Schema.String });
const rows = Array.from({ length: count }, (_, index) => ({
	id: nameOf(index),
	detail: DETAILS[index % DETAILS.length] ?? ''
}));

const Message = UiSchema.TaggedEnum({
	Moved: { from: Schema.Number, to: Schema.Number },
	Reversed: {},
	Added: {},
	Removed: {}
});

const WORDS = { up: 'Up', down: 'Down', putBack: 'Put back', placeHere: 'Place here' };
const SAYS = {
	PickedUp: 'lifted. The arrows move it, Enter places it, Escape puts it back',
	Moved: 'moved',
	Dropped: 'placed',
	Cancelled: 'put back'
};

type Shown = typeof Row.Type;

const Content = (h: Html.H<typeof Message.Type>, { id, detail }: Shown, index: number) =>
	h.div.class('flex min-w-0 flex-1 items-center gap-3').children(
		h.div
			.class('min-w-0 flex-1 text-sm')
			.children(
				h.div.class('truncate font-medium').children(id),
				h.div.class('whitespace-pre-line text-muted-foreground').children(detail)
			),
		Input(h, { props: {}, class: 'w-28 md:w-52' }).attrs({
			'aria-label': `Description of ${id}`,
			placeholder: 'Description'
		}),
		Button(h, {
			variant: 'ghost',
			size: 'sm',
			onPress: Message.Moved({ from: index, to: 0 })
		})
			.attr('aria-label', `Make ${id} the first`)
			.children('First')
	);

const Sorted = Html.component({
	name: 'Sorted',
	model: Schema.Struct({ rows: Schema.Array(Row) }),
	message: Message
}).make({
	init: () => ({ rows }),
	update: {
		Moved: ($, { from, to }) => {
			const rows = [...$.model.rows];
			rows.splice(to, 0, ...rows.splice(from, 1));
			return { rows };
		},
		Reversed: ($) => ({ rows: $.model.rows.toReversed() }),
		Added: ($) => ({ rows: [{ id: 'New picture', detail: 'Just added' }, ...$.model.rows] }),
		Removed: ($) => ({ rows: $.model.rows.slice(1) })
	},
	view: (h, { rows }) => {
		const others = { Reverse: Message.Reversed(), Add: Message.Added(), Remove: Message.Removed() };
		return h.main.class('mx-auto flex max-w-2xl flex-col gap-4 p-4 md:p-8').children(
			h.h1.class('text-lg font-semibold').children('Pictures of the house'),
			h.div
				.class('flex gap-2')
				.children(
					Object.entries(others).map(([name, onPress]) =>
						Button(h, { variant: 'outline', size: 'sm', onPress }).children(name)
					)
				),
			SortableList(h, {
				props: { items: rows.map(({ id }) => id) },
				onEmit: ({ from, to }) => Message.Moved({ from, to }),
				view: (list) =>
					h.div.children(
						SortableListContent(h, list).children(
							rows.map((row, index) => {
								const { id } = row;
								return SortableListItem(h, list, {
									id,
									class: 'flex flex-wrap items-center gap-x-1 gap-y-2 border-b py-2 pr-2'
								}).children(
									SortableListHandle(h, list, { id, label: `Move ${id}` }),
									h.lazy(Content, row, index),
									SortableListSteps(h, list, { ...WORDS, id, class: 'basis-full pl-10' })
								);
							})
						),
						SortableListStatus(
							h,
							list,
							({ _tag, id, position, count }) =>
								`${id} ${SAYS[_tag]}. Place ${position} of ${count}`
						)
					)
			}),
			h.p.class('text-sm text-muted-foreground').children('Everybody in the house sees this order.')
		);
	}
});

BrowserHost.mount(Sorted, {}, document.getElementById('app') ?? document.body).pipe(
	Layer.launch,
	Effect.runFork
);
