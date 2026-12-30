import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { Kept } from './person-store.ts';

export const PINS = 'pins';
export const RECENT = 'recent';
export const OPENED = 'opened';

const MOST_RECENT = 4;
const REMEMBERED = 12;
const REMEMBERED_TABS = 50;

const fieldsIn = (kept: Kept, key: string): Readonly<Record<string, unknown>> => Object(kept[key]);

const namesIn = (value: unknown) =>
	Array.isArray(value) ? value.filter((name) => typeof name === 'string') : undefined;

const timeIn = (value: unknown) => (Number.isFinite(value) ? Number(value) : 0);

export const listIn = (kept: Kept) => {
	const { list } = fieldsIn(kept, PINS);
	return list === null ? null : namesIn(list);
};

export const settledIn = (kept: Kept) => timeIn(fieldsIn(kept, PINS)['at']);

export const Refusal = Schema.Struct({
	why: Schema.Literals(['full', 'lost']),
	heard: Schema.Array(Schema.String)
});
type Refusal = typeof Refusal.Type;
const refusalFrom = Schema.decodeUnknownOption(Refusal);
export const refusalIn = (kept: Kept) =>
	Option.getOrUndefined(refusalFrom(fieldsIn(kept, PINS)['refusal']));
export const heardIn = ({ why, heard }: Refusal, tab: string): Refusal => ({
	why,
	heard: [tab, ...heard].slice(0, REMEMBERED_TABS)
});

const Name = Schema.String;
export const Unsent = Schema.Struct({
	id: Schema.String,
	tab: Schema.String,
	first: Schema.NullOr(Schema.Array(Name)),
	change: Schema.Union([
		Schema.TaggedStruct('Pin', { entry: Name, before: Schema.NullOr(Name) }),
		Schema.TaggedStruct('Unpin', { entry: Name })
	])
});
export type Unsent = typeof Unsent.Type;
const unsentFrom = Schema.decodeUnknownOption(Schema.Array(Unsent));

export const unsentIn = (kept: Kept) =>
	Option.getOrElse(unsentFrom(fieldsIn(kept, PINS)['unsent']), (): readonly Unsent[] => []);

const placesIn = (kept: Kept) => namesIn(fieldsIn(kept, RECENT)['list']) ?? [];
const lastOpenedIn = (kept: Kept) => namesIn(fieldsIn(kept, RECENT)['last']) ?? placesIn(kept);

export const recentIn = (kept: Kept, isShown: (entry: string) => boolean) => {
	const shown = lastOpenedIn(kept).filter(isShown).slice(0, MOST_RECENT);
	return placesIn(kept).filter((entry) => shown.includes(entry));
};

export const recentAfter = (kept: Kept, entry: string, recent: readonly string[]) => {
	const others = (names: readonly string[]) => names.filter((name) => name !== entry);
	const last = [entry, ...others(lastOpenedIn(kept))].slice(0, REMEMBERED);
	const places = placesIn(kept);
	const list = recent.includes(entry) ? places : [entry, ...others(places)];
	return { last, list: list.filter((name) => last.includes(name)) };
};

export const openedIn = (kept: Kept, entry: string) =>
	timeIn(fieldsIn(kept, OPENED)[entry]) || undefined;
