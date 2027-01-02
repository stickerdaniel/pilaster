import type * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import {
	CHECKED,
	actionsOf,
	checksOf,
	fileFieldsOf,
	inputOutlinesOf,
	itemsOf,
	mayRead,
	NO_CHECKS,
	offersIn,
	othersOf,
	outlineOf,
	refuse,
	refuseUnknown,
	relationsOf,
	secretsIn,
	useIn,
	type AnyResource,
	type OfferedOther,
	type ListedIn,
	type RecordChecks,
	type RecordSchema,
	type ReferenceOf,
	type Relation
} from '#repo/core/internal';
import { FILE_PASTS, type Attaching } from './attaching.ts';
import { DELETION_PASTS, type Deletion } from './deletion.ts';
import type { PartOf } from './flat.ts';
import { checkOpen, checkPath, referenceIn } from './path.ts';
import { late } from './late.ts';
import type { LinkParts } from './link.ts';
import type { Holds } from './named.ts';
import type { Ordering } from './ordering.ts';
import { checkJoining } from './own-names.ts';
import type { SecretParts } from './secret-parts.ts';
import { markedBy } from './secret-marks.ts';
import type { WhereOf } from './filter.ts';
import type { TableShape } from './store.ts';
import type { Suggests } from './suggests.ts';
import type { AnyRecord, AnySighted, Checked, Rules, RulesOn, Where } from './sight.ts';

export interface ByHand<
	A extends Domain.Aggregate.Any,
	S extends RecordSchema,
	Person
> extends Rules<S, Person> {
	readonly aggregate: A;
	readonly schema: S;
	readonly record: (event: Domain.Aggregate.EventOf<A>) => S['Type'];
	readonly checks?: RecordChecks;
	readonly choosable?: WhereOf<S['Type']>;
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
	<
		A extends Domain.Aggregate.Any,
		S extends RecordSchema,
		const Ac extends RulesOn<keyof S['fields'], Person, S['Type']> = Record<never, never>
	>(
		origin: ByHand<A, S, Person> & {
			readonly access?: Checked<Ac, keyof S['fields'], Person, S['Type']>;
		}
	): Omit<ByHand<A, S, Person>, 'access'> & { readonly access?: Ac } => {
		if (CHECKED) {
			refuseUnknown('Records.ByHand', withoutRules(origin), OPTIONS);
			refuseChecked(origin.schema);
			checkJoining(origin.aggregate.aggregateName, origin.schema.fields);
			const [file] = fileFieldsOf(origin.schema.fields);
			if (file)
				refuse(
					`The field ${file[0]} holds a file, and an aggregate by hand keeps no list of its files, so they would stay in the storage for good. Declare it with Records.Aggregate`
				);
			const [secret] = secretsIn(origin.schema.fields);
			if (secret)
				refuse(
					`The field ${secret} holds a secret, and an aggregate by hand would show it as it is stored. Declare it with Records.Aggregate`
				);
		}
		return origin as typeof origin & { readonly access?: Ac };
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
		if (CHECKED) refuseChecked(schema);
		const sighted = ruled as unknown as AnySighted;
		const ruling = late(
			() => import('./ruling.ts'),
			({ rulingOf }) => rulingOf({ sighted, checks, holds })
		);
		return {
			...ruled,
			checkOpen: (stored: S['Type'] | null, sent: PartOf<S>) =>
				Effect.flatMap(asker, (person) =>
					Effect.flatMap(ruling, (rules) => rules.open(person, stored as AnyRecord | null, sent))
				),
			checkFit: (stored: S['Type'] | null, record: S['Type'], sent: PartOf<S>) =>
				Effect.flatMap(asker, (person) =>
					Effect.flatMap(ruling, (rules) =>
						rules.fit(person, record as AnyRecord, stored as AnyRecord | null, sent)
					)
				),
			checkChosen: (chosen: {
				readonly [F in ReferenceOf<S>]?: [ListedIn<S, F>] extends [never] ? Read : readonly Read[];
			}) =>
				Effect.flatMap(asker, (person) =>
					Effect.flatMap(ruling, (rules) => rules.chosen(person, chosen))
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
	readonly begins?: string | undefined;
	readonly checks: RecordChecks;
	readonly choosable: Where;
	readonly removedBy: readonly string[];
	readonly recordOf: (event: AnyEvent) => AnyRecord;
	readonly messageOf: (event: AnyEvent) => string | null;
	readonly storedIn: (state: unknown) => AnyRecord | null;
	readonly deletion?: Deletion | undefined;
	readonly ordering?: Ordering | undefined;
	readonly link?: LinkParts | undefined;
	readonly empties?: Pick<Deletion, 'Deleted' | 'Emptied'> | LinkParts | undefined;
	readonly attaching?: Attaching | undefined;
	readonly readings?: SecretParts | undefined;
}

const recordIn = (held: unknown) =>
	(held as { readonly record?: AnyRecord } | null)?.record ?? null;

const recordOrEvent = (event: AnyEvent) =>
	(event as { readonly record?: AnyRecord }).record ?? (event as unknown as AnyRecord);

export type From = { readonly schema: RecordSchema } & (
	{ readonly aggregateName: string } | { readonly aggregate: { readonly aggregateName: string } }
);

export type NameIn<O extends From> = O extends { readonly aggregateName: infer N extends string }
	? N
	: O extends { readonly aggregate: { readonly aggregateName: infer N extends string } }
		? N
		: never;

export const originOf = (from: From): Origin => {
	if ('between' in from) {
		const { link, checks } = from as unknown as {
			readonly link: LinkParts;
			readonly checks: RecordChecks;
		};
		return {
			aggregate: from as unknown as Domain.Aggregate.Any,
			sighted: from as unknown as AnySighted,
			archives: false,
			begins: link.Added.tag,
			checks,
			choosable: {},
			link,
			empties: link,
			removedBy: [link.Removed.tag, link.Deleted.tag],
			recordOf: recordOrEvent,
			messageOf: () => null,
			storedIn: recordIn
		};
	}
	if ('aggregateName' in from) {
		const deletion = 'Emptied' in from ? (from as unknown as Deletion) : undefined;
		const marked = markedBy(from.schema.fields);
		const attaching = FILE_PASTS.every((past) => past in from)
			? (from as unknown as Attaching)
			: undefined;
		return {
			aggregate: from as unknown as Domain.Aggregate.Any,
			sighted: from as unknown as AnySighted,
			archives: true,
			begins: (from as unknown as { readonly Created: Domain.Event.Any }).Created.tag,
			checks: (from as unknown as { readonly checks: RecordChecks }).checks,
			choosable: { archived: false } as Where,
			deletion,
			ordering: (from as { readonly ordering?: Ordering }).ordering,
			empties: deletion,
			attaching,
			readings: 'SecretShown' in from ? (from as unknown as SecretParts) : undefined,
			removedBy: deletion ? DELETION_PASTS.map((past) => deletion[past].tag) : [],
			recordOf: (event) => marked(recordOrEvent(event)),
			messageOf: () => null,
			storedIn: (state) => marked(recordIn(state))
		};
	}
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
	readonly takesLens: boolean;
	readonly suggests: Suggests;
	readonly ownFilters: AnyResource['ownFilters'];
	readonly rows: Domain.Projection.Any;
	readonly past?: { readonly rows: Domain.Projection.Any; readonly table: string } | undefined;
	readonly waits: readonly Domain.Projection.Any[];
}

const listed = new WeakMap<RecordSchema, Listed>();

export const list = (resource: Listed) => {
	listed.set(resource.origin.sighted.schema, resource);
	return resource;
};

export const originFor = (schema: RecordSchema) => listed.get(schema)?.origin;

export const listedFor = (schema: RecordSchema) => listed.get(schema);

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

export const listedOf = (relation: RecordSchema, field: string) => {
	const target =
		listed.get(relation) ??
		refuse(
			`${field} refers to a schema that no resource made with Records.Resource shows. Make a resource for it, and refer to the schema of its aggregate`
		);
	return target.origin.link
		? refuse(
				`${field} refers to ${target.resourceName}, which shows links. Refer to one of the two records that a link is between`
			)
		: target;
};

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
	const { origin, resourceName, shape, suggests } = resource;
	const found = known.get(resource);
	if (found) return found;
	const { schema } = origin.sighted;
	if (CHECKED) {
		const listed = shape.sorts.find(
			(field) => itemsOf((schema.fields[field] ?? schema).ast).length
		);
		if (listed) refuse(`${resourceName} cannot sort by ${listed}, because it holds a list`);
	}
	const references = relationsOf(schema).map(({ relation, ...reference }) => {
		const { field } = reference;
		const target = listedOf(relation(), `The field ${field} of ${resourceName}`);
		if (CHECKED && shape.sorts.includes(field))
			refuse(
				`${resourceName} cannot sort by ${field}, because the table holds the id of the reference and not its name`
			);
		return { ...reference, target };
	});
	const checkPaths = (word: string, name: string, paths: Suggests) => {
		for (const [field, path] of Object.entries(paths)) {
			const chosen =
				typeof path === 'string' && references.find((each) => each.field === referenceIn(path));
			if (!chosen) continue;
			const { sighted, aggregate } = chosen.target.origin;
			const at = `${word} of ${name} has ${field} from ${path}`;
			checkOpen(at, path, sighted.access);
			if (CHECKED)
				checkPath(at, { name, schema }, field, path, {
					name: aggregate.aggregateName,
					schema: sighted.schema
				});
		}
	};
	checkPaths('derives', origin.aggregate.aggregateName, useIn(schema).derives);
	checkPaths('suggests', resourceName, suggests);
	known.set(resource, references);
	return references;
};

export const endsBeside = (link: Listed, through: string) =>
	referencesOf(link).filter(
		({ field }) => field !== through && link.origin.link?.between.includes(field)
	);

export const listedBy = ({ of }: { readonly of: () => { readonly schema: RecordSchema } }) =>
	listed.get(of().schema) ?? refuse('Nobody lists it');

const withEnds = (listed: Listed, through: string) => [
	listed,
	...endsBeside(listed, through).map(({ target }) => target)
];

export const listedByConditions = ({ resource }: Listed) =>
	othersOf(resource()).flatMap((other) => withEnds(listedBy(other), other.through));

export const offeredBy = (own: Listed, { of }: OfferedOther) => (of ? listedBy({ of }) : own);

export const listedByOffers = (own: Listed) =>
	Object.values(offersIn(own.origin.sighted.schema))
		.flatMap(({ has = {} }) => Object.values(has))
		.flatMap((other) => withEnds(offeredBy(own, other), other.through));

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

export const belowTitleOf = (listed: Listed) => {
	const { subtitle } = listed.resource();
	return subtitle === undefined
		? undefined
		: referencesOf(listed).find(({ field }) => field === subtitle);
};

export const isNamedByRelation = (listed: Listed) =>
	referencesOf(listed).some(({ field }) => field === listed.title);

export const decisionOn = (aggregate: object, command: unknown) => {
	const { decisions = [] } = aggregate as { readonly decisions?: readonly Domain.Decision.Any[] };
	return decisions.find((each) => (each.command as unknown) === command);
};
