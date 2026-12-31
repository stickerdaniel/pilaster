import { useIn, type AnyResource, type RecordSchema } from '#repo/core/internal';
import type * as Use from './in-use.ts';

let late: typeof Use | undefined;

export const loadUse = async () => (late ??= await import('./in-use.ts'));

const isRuled = (schema: RecordSchema) => {
	const { when, derives } = useIn(schema);
	return Object.keys({ ...when, ...derives }).length > 0;
};

export const loadUseFor = (schema: RecordSchema) => (isRuled(schema) ? loadUse() : undefined);

const isRuledInForm = ({ schema, create, update }: AnyResource) =>
	isRuled(schema) ||
	[create, update].some((action) =>
		Object.values(action?.suggests ?? {}).some((suggest) => typeof suggest === 'string')
	);

export const loadUseInForm = (resource: AnyResource) =>
	isRuledInForm(resource) ? loadUse() : undefined;

export const formRuleOf = (resource: AnyResource) => (isRuledInForm(resource) ? late : undefined);

export const ruleOf = (schema: RecordSchema) => (isRuled(schema) ? late : undefined);
