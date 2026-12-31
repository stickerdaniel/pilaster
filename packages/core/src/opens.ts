import * as Schema from 'effect/Schema';
import { refuse } from './declare.ts';

type Named = 'id' | 'lens' | 'page' | 'href';
type Only<Name extends Named> = { readonly [N in Name]: string } & {
	readonly [N in Exclude<Named, Name>]?: never;
};

export type OpenedRecord = Only<'id'> & { readonly resourceName: string };
export type OpenedPlace =
	OpenedRecord | (Only<'lens'> & { readonly resourceName: string }) | Only<'page'>;
export type OpenedAfter = OpenedPlace | (Only<'href'> & { readonly title: string });

export const PLACES = [
	Schema.Struct({ resourceName: Schema.String, id: Schema.String }),
	Schema.Struct({ resourceName: Schema.String, lens: Schema.String }),
	Schema.Struct({ page: Schema.String })
] as const;

export const Opens = Schema.Union([
	...PLACES,
	Schema.Struct({ title: Schema.String, href: Schema.String })
]);
export type Opens = typeof Opens.Type;

export const checkOne = <O extends object>(
	who: string,
	opens: O,
	names: readonly [Named, ...Named[]]
): O => {
	const named = names.filter((name) => name in opens);
	return named.length === 1
		? opens
		: refuse(
				`${who} opens ${named.join(' and ') || 'nothing'}. Give opens exactly one of ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
			);
};
