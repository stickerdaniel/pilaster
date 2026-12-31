import type * as Schema from 'effect/Schema';
import { Choice } from './choice.ts';
import type { LensAsked } from './lens.ts';

export interface OwnChoice {
	readonly title: string;
	readonly where: (asked: LensAsked<never>) => object;
}

export interface OwnFilter {
	readonly kind: 'Filter';
	readonly filterName: string;
	readonly title: string;
	readonly choices: { readonly [choice in string]: OwnChoice };
}

export type OwnFilters = { readonly [name in string]?: OwnFilter };

export const choiceOf = ({ title, choices }: OwnFilter): Schema.Constraint =>
	Choice(
		Object.fromEntries(Object.entries(choices).map(([name, { title }]) => [name, title]))
	).annotate({ title });
