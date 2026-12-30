import type { AskedFilters } from './address.ts';
import type { RecordSchema } from './record.ts';
import type { AnyResource } from './resource.ts';

export type Open<
	S extends RecordSchema,
	F extends string,
	V extends AnyResource['filterAs'] = Record<never, never>
> = AskedFilters<
	Omit<AnyResource, 'schema' | 'filters' | 'filterAs'> & {
		readonly schema: S;
		readonly filters: readonly F[];
		readonly filterAs: V;
	}
>;
