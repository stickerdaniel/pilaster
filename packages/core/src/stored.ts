import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import type { AnyResource } from './resource.ts';

const UNCHECKED = { disableChecks: true };
const codecOf = memoize((schema: Schema.Constraint) =>
	Schema.toCodecJson(schema as unknown as Schema.Codec<unknown>)
);

export const encodedIn = ({ schema }: AnyResource, id: string, value: unknown) =>
	Schema.encodeUnknownSync(codecOf(schema.fields[id] ?? Schema.Never), UNCHECKED)(value);

export const decodedIn = ({ schema }: AnyResource, id: string, stored: unknown) =>
	Schema.decodeUnknownSync(codecOf(schema.fields[id] ?? Schema.Never), UNCHECKED)(stored);
