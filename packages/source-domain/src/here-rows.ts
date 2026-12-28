import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { inOrder, type WhoIsHere } from '#repo/core/internal';

export const MOST_TABS = 20;
const MOST_NAMES = 3;

interface Tab {
	readonly person: string;
	readonly tab: string;
}

interface RecordPlace {
	readonly resource: string;
	readonly id: string;
}

type TabPlace = Tab & RecordPlace;

export type Editor = Tab & { readonly name: string };

export interface HereRows {
	readonly edit: (tab: TabPlace & Editor, seconds: number) => Effect.Effect<void>;
	readonly editors: (record: RecordPlace) => Effect.Effect<readonly Editor[]>;
	readonly leave: (place: TabPlace) => Effect.Effect<void>;
	readonly forget: (person: string) => Effect.Effect<void>;
}

export const toldTo = ({ person, tab }: Tab, editors: readonly Editor[]): WhoIsHere => {
	const others = new Map(
		editors.filter((each) => each.person !== person).map((each) => [each.person, each.name])
	);
	return {
		others: [...others.values()].sort(inOrder).slice(0, MOST_NAMES),
		count: others.size,
		editsElsewhere: editors.some((each) => each.person === person && each.tab !== tab)
	};
};

export const memoryHere = (): HereRows => {
	const tabs = new Map<string, TabPlace & Editor & { readonly until: number }>();
	const keyOf = ({ person, tab }: Tab) => JSON.stringify([person, tab]);
	return {
		edit: (tab, seconds) =>
			Effect.map(Clock.currentTimeMillis, (now) => {
				for (const [key, { until }] of tabs) if (until <= now) tabs.delete(key);
				tabs.set(keyOf(tab), { ...tab, until: now + seconds * 1000 });
				const own = [...tabs.values()].filter(({ person }) => person === tab.person);
				for (const surplus of own.sort((a, b) => b.until - a.until).slice(MOST_TABS))
					tabs.delete(keyOf(surplus));
			}),
		editors: ({ resource, id }) =>
			Effect.map(Clock.currentTimeMillis, (now) =>
				[...tabs.values()].filter(
					(tab) => tab.resource === resource && tab.id === id && tab.until > now
				)
			),
		leave: (place) =>
			Effect.sync(() => {
				const held = tabs.get(keyOf(place));
				if (held?.resource === place.resource && held.id === place.id) tabs.delete(keyOf(place));
			}),
		forget: (person) =>
			Effect.sync(() => {
				for (const [key, tab] of tabs) if (tab.person === person) tabs.delete(key);
			})
	};
};
