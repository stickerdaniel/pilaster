import * as Schema from 'effect/Schema';
import { AnyRow } from './kit.ts';

const Offered = Schema.Json as unknown as Schema.Codec<object, unknown>;

export const Here = Schema.Struct({
	resource: Schema.String,
	row: Schema.NullOr(AnyRow),
	available: Offered
});
export type Here = typeof Here.Type;
