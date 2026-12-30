import * as SchemaAST from 'effect/SchemaAST';
import type * as Schema from 'effect/Schema';
import { mayHide } from './access.ts';
import { present } from './ast.ts';
import { targetOf } from './field.ts';
import { otherEndOf, type LinkEnd } from './link-end.ts';
import { fieldsOfPart, partsIn } from './part-list.ts';
import { mayRead, type AnyResource } from './resource.ts';
import type { Query, Right } from './right.ts';

export interface Naming {
	readonly resource: AnyResource;
	readonly field: string;
	readonly inParts: boolean;
	readonly other?: LinkEnd | undefined;
}

export const namingOf = (
	{ schema }: Pick<AnyResource, 'schema'>,
	among: readonly AnyResource[]
): readonly Naming[] =>
	among.flatMap((resource) =>
		Object.entries(resource.schema.fields).flatMap(([field, held]) => {
			const parts = partsIn(held);
			const inParts = parts !== undefined;
			const own = parts ? Object.values(fieldsOfPart(parts)) : [held];
			const other = otherEndOf(resource, field, among);
			return own.some((each) => targetOf(each) === schema)
				? [{ resource, field, inParts, other }]
				: [];
		})
	);

const namesIn = (filters: Schema.Constraint | undefined): readonly PropertyKey[] => {
	const ast = filters && present(filters.ast);
	return ast && SchemaAST.isObjects(ast) ? ast.propertySignatures.map(({ name }) => name) : [];
};

const countsBy = ({ reads }: AnyResource, field: string) => {
	const { definition } = reads.total as Query & {
		readonly definition?: { readonly input?: Readonly<Record<string, Schema.Constraint>> };
	};
	const input = definition?.input ?? {};
	return Object.hasOwn(input, field) || namesIn(input['filters']).includes(field);
};

export interface Hanging {
	readonly counted: ReadonlyArray<Naming & { readonly open: AnyResource['open'] }>;
	readonly inParts: readonly Naming[];
	readonly unseen: boolean;
	readonly uncounted: boolean;
}

const isEverything = (narrowed: boolean | object | undefined) =>
	narrowed === false || (typeof narrowed === 'object' && Object.keys(narrowed).length === 0);

export const hangingFor = (
	naming: readonly Naming[],
	{ person, holds }: { readonly person: unknown; readonly holds: (right: Right) => boolean }
): Hanging => {
	const isShown = ({ resource, field }: Naming) =>
		mayRead(resource, 'list', holds) && !mayHide(resource, person)(field);
	const isWhole = (resource: AnyResource | undefined) =>
		isEverything(resource?.narrows?.(person as never));
	const showsAll = ({ target }: LinkEnd) =>
		target !== undefined && mayRead(target, 'record', holds) && isWhole(target);
	const isNarrowed = ({ resource, other }: Naming) =>
		!isWhole(resource) || (other !== undefined && !showsAll(other));
	const shown = naming.filter(isShown);
	const direct = shown.filter(({ inParts }) => !inParts);
	const counted = direct.filter(({ resource, field }) => countsBy(resource, field));
	return {
		counted: counted.map((each) => {
			const { resource } = each;
			const isHidden = mayHide(resource, person);
			const mayAsk = Object.keys(resource.open ?? {}).every(
				(field) => field !== each.field && countsBy(resource, field) && !isHidden(field)
			);
			return { ...each, open: mayAsk ? resource.open : undefined };
		}),
		inParts: shown.filter(({ inParts }) => inParts),
		unseen: shown.length < naming.length || shown.some(isNarrowed),
		uncounted: counted.length < direct.length
	};
};
