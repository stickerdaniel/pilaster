import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Mount } from 'effect/ui';
import { keptUntilSignOut } from '../session/sessions.ts';
import { VIEWS } from './late-views.ts';

export const Columns = Schema.Record(Schema.String, Schema.Unknown);

export const Choice = Schema.Union([Schema.Number, Columns]);
export type Choice = typeof Choice.Type;

export const Kept = Schema.Record(Schema.String, Choice);
export type Kept = typeof Kept.Type;

export const columnsOf = (list: string) => `columns.${list}`;
export const numbersKeyOf = (list: string) => `numbers.${list}`;
export const pageSizeOf = (list: string) => `page-size.${list}`;

export const LETTERS = 'letters';
export const lettersIn = (kept: Kept) => kept[LETTERS] !== 0;

export const FOLDED_GROUPS = 'folded-groups';

export const columnsIn = (kept: Kept, list: string): typeof Columns.Type => {
	const columns = kept[columnsOf(list)];
	return typeof columns === 'object' ? columns : {};
};

const choiceIn = Schema.decodeUnknownOption(Schema.fromJsonString(Choice));

const storeOf = (person: string) => (all: KeyValueStore.KeyValueStore) => {
	const store = KeyValueStore.prefix(all, `${encodeURIComponent(person)}/`);
	const passing = KeyValueStore.prefix(all, keptUntilSignOut(person));
	const at = (key: string) => (key === VIEWS ? passing : store);
	return {
		keys: Effect.map(store.keys, (keys) => [...keys, VIEWS]),
		get: (key: string) => at(key).get(key),
		set: (key: string, value: string) => at(key).set(key, value)
	};
};

const readFrom = (store: ReturnType<ReturnType<typeof storeOf>>) =>
	Effect.gen(function* () {
		const kept: Record<string, Choice> = {};
		for (const key of yield* store.keys)
			for (const choice of Option.toArray(choiceIn(yield* store.get(key)))) kept[key] = choice;
		return kept;
	}).pipe(Effect.orElseSucceed((): Kept => ({})));

export const keptBy = (person: string) =>
	Effect.flatMap(KeyValueStore.KeyValueStore, (all) => readFrom(storeOf(person)(all)));

export const keptAfter = (kept: Kept, key: string, choice: Choice | null): Kept => {
	const before = kept[key];
	const isPart = typeof choice === 'object' && choice !== null && typeof before === 'object';
	return { ...kept, [key]: isPart ? { ...before, ...choice } : (choice ?? {}) };
};

export const OtherTabs = Mount.makeStream(
	'OtherTabs',
	{ args: { person: Schema.String } },
	(_, { person }) =>
		Stream.fromEventListener(window, 'storage').pipe(Stream.mapEffect(() => keptBy(person)))
);

export class Keep extends Command.Service<Keep>()('ui/Keep', {
	args: { person: Schema.String, key: Schema.String, choice: Schema.NullOr(Choice) }
}) {
	static readonly layer = this.toLayer(
		Effect.map(KeyValueStore.KeyValueStore, (all) => ({ person, key, choice }) => {
			const store = storeOf(person)(all);
			return readFrom(store).pipe(
				Effect.flatMap((kept) => store.set(key, JSON.stringify(keptAfter(kept, key, choice)[key]))),
				Effect.ignore
			);
		})
	);
}
