import * as Schema from 'effect/Schema';
import type * as OrderedRows from './ordered-rows.ts';

let late: typeof OrderedRows | undefined;

export const lateOrder = () => late;

export const loadOrder = async () => {
	late ??= await import('./ordered-rows.ts').catch(() => undefined);
};

export const Move = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	after: Schema.NullOr(Schema.String),
	before: Schema.NullOr(Schema.String),
	savedAt: Schema.NullOr(Schema.Number),
	says: Schema.String
});
export type Move = typeof Move.Type;
