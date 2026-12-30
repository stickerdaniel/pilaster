import * as Domain from '@alchemy.run/domain';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import { Desk, SavedView, type DeskChange, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { markedBy, NoticeMarks } from './notice-marks.ts';
import { onlyThese, StrictCommand } from './strict.ts';

const MOST_PINS = 30;
const MOST_VIEWS = 200;
const MOST_CHANGES = 200;
const MOST_KEYS = 1000;
const LONGEST_NAME = 200;
const LONGEST_VIEW = 10_000;

const Name = Schema.String.check(
	Schema.makeFilter(
		(name) =>
			(name !== '' && name.length <= LONGEST_NAME) || `A name has 1 to ${LONGEST_NAME} characters`
	)
);
const KeptView: Schema.Codec<SavedView, unknown> = onlyThese({
	...SavedView.fields,
	id: Name,
	name: Name,
	resource: Name
}).check(
	Schema.makeFilter(
		(view) =>
			JSON.stringify(view).length <= LONGEST_VIEW ||
			`A view has at most ${LONGEST_VIEW.toLocaleString('en')} characters, its search and filters included`
	)
);
const NoticeKeys = Schema.Array(
	Schema.String.check(
		Schema.makeFilter((key) => /^[0-9a-f-]{36}$/.test(key) || 'This is no key of a notice')
	)
);
const Change: Schema.Codec<DeskChange, unknown> = Schema.Union([
	onlyThese({ _tag: Schema.tag('Pin'), entry: Name, before: Schema.NullOr(Name) }),
	onlyThese({ _tag: Schema.tag('Unpin'), entry: Name }),
	onlyThese({ _tag: Schema.tag('KeepView'), view: KeptView }),
	onlyThese({ _tag: Schema.tag('DropView'), id: Name }),
	onlyThese({ _tag: Schema.tag('ReadNotices'), keys: NoticeKeys }),
	onlyThese({ _tag: Schema.tag('RemoveNotices'), keys: NoticeKeys })
]);
const Changes: Schema.Codec<readonly DeskChange[], unknown> = Schema.Array(Change).check(
	Schema.makeFilter(
		({ length }) =>
			length <= MOST_CHANGES || `One command takes at most ${MOST_CHANGES} changes, not ${length}`
	),
	Schema.makeFilter((changes) => {
		const count = changes.reduce((sum, each) => sum + ('keys' in each ? each.keys.length : 0), 0);
		return (
			count <= MOST_KEYS ||
			`One command marks at most ${MOST_KEYS.toLocaleString('en')} notices, not ${count.toLocaleString('en')}`
		);
	})
);

const HeldDesk = Schema.Struct({ ...Desk.fields, notices: Schema.optionalKey(NoticeMarks) });
type HeldDesk = typeof HeldDesk.Type;

const EMPTY: HeldDesk = { pins: null, views: [] };

const applied = (desk: HeldDesk, change: DeskChange, at: number): HeldDesk => {
	const { pins, views, notices = [] } = desk;
	switch (change._tag) {
		case 'Pin': {
			const others = (pins ?? []).filter((entry) => entry !== change.entry);
			const at = change.before === null ? -1 : others.indexOf(change.before);
			return { ...desk, pins: others.toSpliced(at < 0 ? others.length : at, 0, change.entry) };
		}
		case 'Unpin':
			return { ...desk, pins: (pins ?? []).filter((entry) => entry !== change.entry) };
		case 'KeepView': {
			const at = views.findIndex(({ id }) => id === change.view.id);
			return { ...desk, views: at < 0 ? [...views, change.view] : views.with(at, change.view) };
		}
		case 'DropView':
			return { ...desk, views: views.filter(({ id }) => id !== change.id) };
		case 'ReadNotices':
		case 'RemoveNotices': {
			const marked = markedBy(notices, change, at);
			return marked === notices ? desk : { ...desk, notices: marked };
		}
	}
};

const arranged = (desk: HeldDesk, changes: readonly DeskChange[], at: number) =>
	changes.reduce((held, change) => applied(held, change, at), desk);

const overfull = (held: Desk, next: Desk) => {
	const isMore = (most: number, before = 0, after = 0) => after > most && after > before;
	if (isMore(MOST_PINS, held.pins?.length, next.pins?.length))
		return `A menu holds at most ${MOST_PINS} pins. Remove one first`;
	if (isMore(MOST_VIEWS, held.views.length, next.views.length))
		return `A person saves at most ${MOST_VIEWS} views. Remove one first`;
	return undefined;
};

const storeOf = <
	Session extends Right,
	Person extends Actor,
	const Name extends string,
	const Tag extends string
>(
	{ session, person: asker }: Setup<Session, Person>,
	{
		name,
		command,
		description,
		mayArrange
	}: {
		readonly name: Name;
		readonly command: Tag;
		readonly description: string;
		readonly mayArrange: (person: Person, id: string) => boolean;
	}
) => {
	const asking = asker as Context.Key<never, Person>;

	const Arranged = Domain.Event(`Pilaster${name}Arranged`, {
		id: Schema.String,
		changes: Changes
	});
	const Kept = Domain.Event(`Pilaster${name}Kept`, { id: Schema.String, desk: HeldDesk });
	const OfAnother = Domain.Rejection(`Pilaster${name}OfAnother`);
	const Full = Domain.Rejection(`Pilaster${name}Full`, { reason: Schema.String });

	const Arrange = Object.assign(
		StrictCommand(
			command,
			{
				middleware: [session] as readonly [Session],
				input: { id: Schema.String, changes: Changes },
				events: [Arranged],
				rejects: [OfAnother, Full]
			},
			{ description }
		),
		{ servesPanel: true as const }
	);
	const Store = Domain.Aggregate(`Pilaster${name}`, {
		id: Schema.String,
		state: HeldDesk,
		initial: EMPTY,
		commands: [Arrange],
		events: [Kept],
		keyOf: ({ id }) => id,
		decide: {
			[command]: Effect.fn(function* (
				held: HeldDesk,
				{ id, changes }: { readonly id: string; readonly changes: readonly DeskChange[] }
			) {
				if (!mayArrange(yield* asking, id)) return yield* new OfAnother();
				const at = yield* Clock.currentTimeMillis;
				const next = arranged(held, changes, at);
				const reason = overfull(held, next);
				if (reason !== undefined) return yield* new Full({ reason });
				return Equal.equals(next, held) ? [] : [new Arranged({ id, changes })];
			})
		} as never,
		evolve: {
			[`Pilaster${name}Arranged`]: (
				held: HeldDesk,
				{ changes }: { readonly changes: readonly DeskChange[] },
				{ at }: Domain.Aggregate.Envelope
			) => arranged(held, changes, DateTime.toEpochMillis(at)),
			[`Pilaster${name}Kept`]: (_: HeldDesk, { desk }: { readonly desk: HeldDesk }) => desk
		} as never
	});
	const Keep = Domain.Compaction(`PilasterKeep${name}`, {
		of: Store,
		rollup: (desk, { id }) => [new Kept({ id, desk })] as never
	});
	const Tidy = Domain.Policy(`PilasterTidy${name}`, { from: Store, on: [Arranged] });
	const Forget = Domain.Rewrite(`PilasterForget${name}`, { of: Store, delete: true });

	return { Store, Arrange, Keep, Tidy, Forget };
};

export const deskOf = <Session extends Right, Person extends Actor>(
	setup: Setup<Session, Person>
) =>
	storeOf(setup, {
		name: 'Desk',
		command: 'PilasterArrange',
		description:
			'Change your own pins and saved views, and mark your notices as read or removed, by the keys that PilasterPulse gives. The id is your own id as a person.',
		mayArrange: (person, id) => person.id === id
	});

type Parts<Session extends Right> = ReturnType<typeof deskOf<Session, Actor>>;
type Part<Session extends Right, P extends keyof Parts<Session>> = Parts<Session>[P];
export interface DeskStore<Session extends Right> extends Part<Session, 'Store'> {
	readonly aggregateName: 'PilasterDesk';
}
export interface DeskKeep<Session extends Right> extends Part<Session, 'Keep'> {
	readonly compactionName: 'PilasterKeepDesk';
}
export interface DeskTidy<Session extends Right> extends Part<Session, 'Tidy'> {
	readonly policyName: 'PilasterTidyDesk';
}
export interface DeskForget<Session extends Right> extends Part<Session, 'Forget'> {
	readonly rewriteName: 'PilasterForgetDesk';
}

export type StoreOfPerson = ReturnType<typeof deskOf<Right, Actor>>;
