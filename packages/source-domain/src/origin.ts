import type * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import {
	actionsOf,
	checksOf,
	inputOutlinesOf,
	itemsOf,
	mayRead,
	NO_CHECKS,
	outlineOf,
	refuse,
	refuseUnknown,
	relationOf,
	relationsOf,
	type AnyResource,
	type ListedIn,
	type RecordChecks,
	type RecordSchema,
	type ReferenceOf,
	type Relation
} from '#repo/core/internal';
import type { PartOf } from './flat.ts';
import { fitOf } from './fit.ts';
import { guardOf } from './guard.ts';
import { checkChosen, type Holds } from './references.ts';
import type { TableShape } from './store.ts';
import { isInSight, type AnyRecord, type AnySighted, type Rules, type Where } from './sight.ts';

export interface ByHand<
	A extends Domain.Aggregate.Any,
	S extends RecordSchema,
	Person
> extends Rules<S, Person> {
	readonly aggregate: A;
	readonly schema: S;
	readonly record: (event: Domain.Aggregate.EventOf<A>) => S['Type'];
	readonly checks?: RecordChecks;
	readonly choosable?: Domain.Filter<S['Type']>;
	readonly removedBy?: readonly string[];
	readonly message?: (event: Domain.Aggregate.EventOf<A>) => string | null;
}

const OPTIONS: Record<keyof ByHand<Domain.Aggregate.Any, RecordSchema, never>, true> = {
	aggregate: true,
	schema: true,
	record: true,
	checks: true,
	choosable: true,
	removedBy: true,
	message: true,
	sees: true,
	access: true
};

const RULES = ['checkOpen', 'checkFit', 'checkChosen'];

const withoutRules = (origin: object) =>
	Object.fromEntries(Object.entries(origin).filter(([option]) => !RULES.includes(option)));

const refuseChecked = (schema: RecordSchema) => {
	if (checksOf(schema).filters.length > 0)
		refuse(
			'This schema has a check over the whole record, so nobody could read a stored record that breaks it. Give schema without the check, and the check itself as checks: Admin.checksOf(...)'
		);
};

export const byHandWith =
	<Person>() =>
	<A extends Domain.Aggregate.Any, S extends RecordSchema>(origin: ByHand<A, S, Person>) => {
		refuseUnknown('Records.ByHand', withoutRules(origin), OPTIONS);
		refuseChecked(origin.schema);
		return origin;
	};

export interface Ruled<S extends RecordSchema, Person> extends Pick<Rules<S, Person>, 'access'> {
	readonly schema: S;
	readonly checks?: RecordChecks;
}

export interface Read {
	readonly id: string;
	readonly state: unknown;
}

export const rulesWith =
	<Id, Person>(asker: Context.Key<Id, Person>, holds: Holds) =>
	<S extends RecordSchema>(ruled: Ruled<S, Person>) => {
		const { schema, checks = NO_CHECKS } = ruled;
		refuseChecked(schema);
		const sighted = ruled as unknown as AnySighted;
		const { sets } = guardOf(sighted);
		const mayOpen = mayOpenWith(holds, schema);
		const fits = fitOf(sighted, checks, (person, stored, record) => {
			const shown = listed.get(schema)?.origin.sighted ?? sighted;
			return mayOpen(person) && isInSight(shown, person, stored ?? record);
		});
		return {
			...ruled,
			checkOpen: (stored: S['Type'] | null, sent: PartOf<S>) =>
				Effect.flatMap(asker, (person) => sets(person, stored as AnyRecord | null, sent)),
			checkFit: (stored: S['Type'] | null, record: S['Type'], sent: PartOf<S>) =>
				Effect.flatMap(asker, (person) =>
					fits(person, record as AnyRecord, stored as AnyRecord | null, sent)
				),
			checkChosen: (chosen: {
				readonly [F in ReferenceOf<S>]?: [ListedIn<S, F>] extends [never] ? Read : readonly Read[];
			}) =>
				Effect.flatMap(asker, (person) =>
					checkChosen(
						holds,
						person,
						Object.entries<Read | readonly Read[] | undefined>(chosen).flatMap(([field, reads]) => {
							const relation = relationOf(schema.fields[field] ?? schema);
							return [reads ?? []]
								.flat()
								.flatMap(({ id, state }) =>
									relation ? [{ field, target: chosenFrom(relation(), field), id, state }] : []
								);
						})
					)
				)
		};
	};

export interface AnyEvent {
	readonly _tag: string;
	readonly by: { readonly name: string };
}

export interface Origin {
	readonly aggregate: Domain.Aggregate.Any;
	readonly sighted: AnySighted;
	readonly archives: boolean;
	readonly checks: RecordChecks;
	readonly choosable: Where;
	readonly removedBy: readonly string[];
	readonly recordOf: (event: AnyEvent) => AnyRecord;
	readonly messageOf: (event: AnyEvent) => string | null;
	readonly storedIn: (state: unknown) => AnyRecord | null;
}

export type From = { readonly schema: RecordSchema } & (
	{ readonly aggregateName: string } | { readonly aggregate: { readonly aggregateName: string } }
);

export const originOf = (from: From): Origin => {
	if ('aggregateName' in from)
		return {
			aggregate: from as unknown as Domain.Aggregate.Any,
			sighted: from as unknown as AnySighted,
			archives: true,
			checks: (from as unknown as { readonly checks: RecordChecks }).checks,
			choosable: { archived: false } as Where,
			removedBy: [],
			recordOf: (event) => (event as unknown as { readonly record: AnyRecord }).record,
			messageOf: () => null,
			storedIn: (held) => (held as { readonly record: AnyRecord } | null)?.record ?? null
		};
	const origin = from as unknown as ByHand<Domain.Aggregate.Any, RecordSchema, never>;
	return {
		aggregate: origin.aggregate,
		sighted: origin,
		archives: false,
		checks: origin.checks ?? NO_CHECKS,
		choosable: origin.choosable ?? {},
		removedBy: origin.removedBy ?? [],
		recordOf: (event) => origin.record(event as never) as AnyRecord,
		messageOf: (event) => origin.message?.(event as never) ?? null,
		storedIn: (state) => state as AnyRecord | null
	};
};

export interface Listed {
	readonly resourceName: string;
	readonly origin: Origin;
	readonly resource: () => AnyResource;
	readonly title: string;
	readonly shape: TableShape;
	readonly rows: Domain.Projection.Any;
}

const listed = new WeakMap<RecordSchema, Listed>();

export const list = (resource: Listed) => {
	listed.set(resource.origin.sighted.schema, resource);
	return resource;
};

const resourceOf = (schema: RecordSchema) => listed.get(schema)?.resource();

export const mayOpenWith =
	(holds: Holds, schema: RecordSchema) =>
	(person: unknown): boolean => {
		const resource = resourceOf(schema);
		return resource !== undefined && mayRead(resource, 'record', holds(person as never));
	};

export interface Reference extends Omit<Relation, 'relation'> {
	readonly target: Listed;
}

export const listedOf = (relation: RecordSchema, field: string) =>
	listed.get(relation) ??
	refuse(
		`${field} refers to a schema that no resource made with Records.Resource shows. Make a resource for it, and refer to the schema of its aggregate`
	);

const keepsOne = ({ aggregate, archives, sighted }: Origin) => {
	const { members = [] } = aggregate.definition.state as {
		readonly members?: readonly unknown[];
	};
	return archives || members.includes(sighted.schema);
};

export const chosenFrom = (relation: RecordSchema, field: string) => {
	const target = listedOf(relation, field);
	const { aggregateName } = target.origin.aggregate;
	return keepsOne(target.origin)
		? target
		: refuse(
				`${field} refers to ${target.resourceName}, and the state of ${aggregateName} is not Schema.NullOr of its schema, so nobody can check the choice`
			);
};

const known = new WeakMap<Listed, readonly Reference[]>();

export const referencesOf = (resource: Listed): readonly Reference[] => {
	const { origin, resourceName, shape } = resource;
	const found = known.get(resource);
	if (found) return found;
	const { schema } = origin.sighted;
	const listed = shape.sorts.find((field) => itemsOf((schema.fields[field] ?? schema).ast).length);
	if (listed) refuse(`${resourceName} cannot sort by ${listed}, because it holds a list`);
	const references = relationsOf(schema).map(({ relation, ...reference }) => {
		const { field } = reference;
		const target = listedOf(relation(), `The field ${field} of ${resourceName}`);
		if (shape.sorts.includes(field))
			refuse(
				`${resourceName} cannot sort by ${field}, because the table holds the id of the reference and not its name`
			);
		return { ...reference, target };
	});
	known.set(resource, references);
	return references;
};

export const tagsIn = ({ fields }: RecordSchema): readonly string[] =>
	Object.entries(fields).flatMap(([field, schema]) =>
		outlineOf(field, schema).kind === 'tags' ? [field] : []
	);

export const offersOf = (resource: Listed): ReadonlyArray<Pick<Reference, 'field' | 'target'>> => {
	const { resourceName, origin } = resource;
	const references = referencesOf(resource);
	const named = new Map(references.map(({ field, target }) => [field, target]));
	for (const action of actionsOf(resource.resource()))
		for (const { id, relation } of inputOutlinesOf(action, origin.sighted.schema))
			if (relation && !named.has(id))
				named.set(id, listedOf(relation, `The field ${id} of ${resourceName}`));
	return [...named].map(([field, target]) => ({ field, target }));
};
