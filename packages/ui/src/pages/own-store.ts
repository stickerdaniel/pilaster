import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { Kept } from './person-store.ts';

export const PINS = 'pins';
export const RECENT = 'recent';
export const OPENED = 'opened';

const MOST_RECENT = 4;
const REMEMBERED = 12;

const fieldsIn = (kept: Kept, key: string): Readonly<Record<string, unknown>> => Object(kept[key]);

const namesIn = (value: unknown) =>
	Array.isArray(value) ? value.filter((name) => typeof name === 'string') : undefined;

export const pinsIn = (kept: Kept) => {
	const { list } = fieldsIn(kept, PINS);
	return list === null ? null : namesIn(list);
};

export const Refusal = Schema.Struct({
	tab: Schema.String,
	why: Schema.Literals(['full', 'lost'])
});
const refusalFrom = Schema.decodeUnknownOption(Refusal);
export const refusalIn = (kept: Kept) =>
	Option.getOrUndefined(refusalFrom(fieldsIn(kept, PINS)['refusal']));

export const settledIn = (kept: Kept) => Number(fieldsIn(kept, PINS)['at'] ?? 0);

const Name = Schema.String;
export const Unsent = Schema.Struct({
	id: Schema.String,
	tab: Schema.String,
	first: Schema.Array(Name),
	change: Schema.Union([
		Schema.TaggedStruct('Pin', { entry: Name, before: Schema.NullOr(Name) }),
		Schema.TaggedStruct('Unpin', { entry: Name })
	])
});
export type Unsent = typeof Unsent.Type;
const unsentFrom = Schema.decodeUnknownOption(Schema.Array(Unsent));

export const unsentIn = (kept: Kept) =>
	Option.getOrElse(unsentFrom(fieldsIn(kept, PINS)['unsent']), (): readonly Unsent[] => []);

export const recentIn = (kept: Kept, isShown: (entry: string) => boolean) =>
	(namesIn(fieldsIn(kept, RECENT)['list']) ?? []).filter(isShown).slice(0, MOST_RECENT);

export const recentAfter = (kept: Kept, entry: string) => ({
	list: [
		entry,
		...(namesIn(fieldsIn(kept, RECENT)['list']) ?? []).filter((each) => each !== entry)
	].slice(0, REMEMBERED)
});

export const openedIn = (kept: Kept, entry: string) => {
	const at = fieldsIn(kept, OPENED)[entry];
	return typeof at === 'number' ? at : undefined;
};
