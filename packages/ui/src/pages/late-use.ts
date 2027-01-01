import { useIn, type AnyResource } from '#repo/core/internal';
import type * as Use from './in-use.ts';

let late: typeof Use | undefined;

export const loadUse = async () => (late ??= await import('./in-use.ts'));

type Ruled = Pick<AnyResource, 'schema'> & Partial<Pick<AnyResource, 'create' | 'update'>>;

const isRuled = ({ schema, create, update }: Ruled) => {
	const { when, derives } = useIn(schema);
	const rules = { ...when, ...derives, ...create?.suggests, ...update?.suggests };
	return Object.values(rules).some((rule) => typeof rule !== 'function');
};

export const loadUseFor = (ruled: Ruled) => (isRuled(ruled) ? loadUse() : undefined);

export const ruleOf = (ruled: Ruled) => (isRuled(ruled) ? late : undefined);
