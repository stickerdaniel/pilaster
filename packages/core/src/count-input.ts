import type * as Schema from 'effect/Schema';
import type { AnyResource } from './resource.ts';
import type { Query } from './right.ts';

type Counting = Query & {
	readonly definition?: { readonly input?: Readonly<Record<string, Schema.Constraint>> };
};

export const countInputOf = ({ reads }: AnyResource) =>
	(reads.total as Counting).definition?.input ?? {};

export const leavesOut = (resource: AnyResource) => 'except' in countInputOf(resource);
