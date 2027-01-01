import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import { Command, Mount } from 'effect/ui';
import { idIn, type PersonId } from '../session/person.ts';
import { keptUntilSignOut } from '../session/sessions.ts';
import { OF_VIEWS, OPENED_VIEWS } from './late-views.ts';

export const Columns = Schema.Record(Schema.String, Schema.Unknown);

export const Choice = Schema.Union([Schema.Number, Columns]);
export type Choice = typeof Choice.Type;

export const Kept = Schema.Record(Schema.String, Choice);
export type Kept = typeof Kept.Type;

export const columnsOf = (list: string) => `columns.${list}`;
export const numbersKeyOf = (list: string) => `numbers.${list}`;
export const pageSizeOf = (list: string) => `page-size.${list}`;

const IN_TAB = 'tab/';
export const inTab = <const Name extends string>(name: Name) => `${IN_TAB}${name}` as const;
const isInTab = (key: string) => key.startsWith(IN_TAB);
export const REMOVES = inTab('removes');

export const LETTERS = 'letters';
export const lettersIn = (kept: Kept) => kept[LETTERS] !== 0;

export const FOLDED_GROUPS = 'folded-groups';

export const columnsIn = (kept: Kept, list: string): typeof Columns.Type => {
	const columns = kept[columnsOf(list)];
	return typeof columns === 'object' ? columns : {};
};

const choiceIn = Schema.decodeUnknownOption(Schema.fromJsonString(Choice));

const isOfViews = (key: string) => OF_VIEWS.some((each) => each === key);
export const viewsOf = (kept: Kept): Kept =>
	Object.fromEntries(Object.entries(kept).filter(([key]) => isOfViews(key)));

const storeOf = (person: PersonId) => (all: KeyValueStore.KeyValueStore) => {
	const store = KeyValueStore.prefix(all, `${encodeURIComponent(person)}/`);
	const passing = KeyValueStore.prefix(all, keptUntilSignOut(person));
	const at = (key: string) => (isOfViews(key) ? passing : store);
	return {
		keys: Effect.map(store.keys, (keys) => [...keys, ...OF_VIEWS]),
		get: (key: string) => at(key).get(key),
		set: (key: string, value: string) => at(key).set(key, value),
		remove: (key: string) => at(key).remove(key)
	};
};

const readFrom = (store: ReturnType<ReturnType<typeof storeOf>>) =>
	Effect.gen(function* () {
		const kept: Record<string, Choice> = {};
		for (const key of yield* store.keys)
			for (const choice of Option.toArray(choiceIn(yield* store.get(key)))) kept[key] = choice;
		return kept;
	}).pipe(Effect.orElseSucceed((): Kept => ({})));

export const keptBy = (person: PersonId) =>
	Effect.flatMap(KeyValueStore.KeyValueStore, (all) => readFrom(storeOf(person)(all)));

export const keptAfter = (kept: Kept, key: string, choice: Choice | null): Kept => {
	if (choice === null) return Struct.omit(kept, [key]);
	const before = kept[key];
	const isPart = typeof choice === 'object' && typeof before === 'object';
	return { ...kept, [key]: isPart ? { ...before, ...choice } : choice };
};

const askedAt = (choice: Choice | undefined) => {
	const at = typeof choice === 'object' ? choice['at'] : undefined;
	return Number.isFinite(at) ? Number(at) : 0;
};

export const keptWith = (mine: Kept, stored: Kept): Kept => ({
	...keptAfter(stored, OPENED_VIEWS, mine[OPENED_VIEWS] ?? {}),
	...Object.fromEntries(
		Object.entries(mine).filter(
			([key, choice]) => isInTab(key) || (key in stored && askedAt(choice) > askedAt(stored[key]))
		)
	)
});

export const OtherTabs = Mount.makeStream(
	'OtherTabs',
	{ args: { person: Schema.String } },
	(_, { person }) =>
		Stream.fromEventListener(window, 'storage').pipe(Stream.mapEffect(() => keptBy(idIn(person))))
);

export class Keep extends Command.Service<Keep>()('ui/Keep', {
	args: { person: Schema.String, key: Schema.String, choice: Schema.NullOr(Choice) }
}) {
	static readonly layer = this.toLayer(
		Effect.map(KeyValueStore.KeyValueStore, (all) => ({ person, key, choice }) => {
			const store = storeOf(idIn(person))(all);
			if (isInTab(key)) return Effect.void;
			if (choice === null) return Effect.ignore(store.remove(key));
			return readFrom(store).pipe(
				Effect.flatMap((kept) => store.set(key, JSON.stringify(keptAfter(kept, key, choice)[key]))),
				Effect.ignore
			);
		})
	);
}
