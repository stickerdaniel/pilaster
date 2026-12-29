import * as Schema from 'effect/Schema';
import type { Parts } from '../import/book.ts';

export interface Sending {
	readonly id: string;
	readonly parts: Parts;
}
export const Sending = Schema.Json as unknown as Schema.Codec<Sending, unknown>;
