import * as Schema from 'effect/Schema';
import type { Parts } from '../import/book.ts';

export const PartsOfImport = Schema.Json as unknown as Schema.Codec<Parts, unknown>;
