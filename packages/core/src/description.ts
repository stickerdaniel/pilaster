import * as Schema from 'effect/Schema';
import {
	Access,
	accessAfter,
	listsFor,
	seenBy,
	staysClosed,
	type PersonOf,
	type Viewed
} from './access.ts';
import { inputsOf, type AnyAction } from './action.ts';
import type { Availability } from './availability.ts';
import { labelOf } from './choice.ts';
import type { AnyDashboard } from './dashboard.ts';
import { fieldOf, type Field } from './field.ts';
import { requiredIn, isEmptyAt, neededIn, unusedIn, withUnfilled } from './in-use.ts';
import { linksOf, linksOn, type Target } from './link.ts';
import { closedTo } from './own-filter.ts';
import type { AnyPanel } from './panel.ts';
import type { RecordOf } from './record.ts';
import { actionsOf, type AnyResource } from './resource.ts';
import { sectionsOn, type Section } from './sections.ts';
import type { Offers } from './source.ts';

const Name = Schema.String;
const Names = Schema.Array(Name);

const Operation = Schema.Literals([
	'list',
	'detail',
	'create',
	'update',
	'action',
	'lens',
	'dashboard'
]);

const Shown = Schema.Struct({
	id: Name,
	title: Schema.String,
	kind: Name,
	languages: Schema.optionalKey(Names),
	labels: Schema.optionalKey(Schema.Record(Name, Schema.String)),
	placement: Schema.String,
	access: Access,
	optional: Schema.Boolean,
	sortable: Schema.Boolean,
	relation: Schema.NullOr(Name),
	choices: Names,
	allChoices: Schema.Boolean
});

const ResponseKind = Schema.Literals(['message', 'danger', 'redirect', 'download', 'modal']);

const Offered = Schema.Struct({
	name: Name,
	context: Schema.Literals(['none', 'record', 'selection']),
	availability: Schema.Literals(['open', 'blocked', 'absent']),
	reason: Schema.NullOr(Name),
	lens: Schema.NullOr(Name),
	answers: Schema.optionalKey(ResponseKind)
});

const LinkShown = Schema.Struct({
	title: Schema.String,
	href: Schema.String,
	opens: Schema.Literals(['here', 'newTab', 'mail'])
});

const Listed = Schema.Struct({
	ids: Names,
	all: Schema.Boolean,
	sort: Schema.NullOr(Schema.Struct({ by: Name, descending: Schema.Boolean }))
});

const ListShown = Schema.Struct({ name: Name, resource: Name, through: Name, fields: Names });

const Refers = Schema.Struct({ resource: Name, id: Schema.String });

export const Response = Schema.Struct({
	kind: ResponseKind,
	refers: Schema.Array(Refers)
});
export type Response = typeof Response.Type;

const place = { resource: Name, operation: Operation, name: Schema.NullOr(Name) };
export const Place = Schema.Struct(place);

export const Description = Schema.TaggedUnion({
	Screen: {
		...place,
		fields: Schema.Array(Shown),
		groups: Schema.optionalKey(Names),
		actions: Schema.Array(Offered),
		links: Schema.optionalKey(Schema.Array(LinkShown)),
		filters: Names,
		lenses: Names,
		metrics: Names,
		lists: Schema.Array(ListShown),
		records: Schema.NullOr(Listed)
	},
	Answered: {
		...place,
		response: Response,
		changed: Schema.Array(
			Schema.Struct({
				...Refers.fields,
				how: Schema.Literals(['created', 'changed', 'removed']),
				values: Schema.Record(Schema.String, Schema.Json)
			})
		)
	},
	Refused: { ...place, reason: Name }
});
export type Description = typeof Description.Type;

export interface ScreenCase<R extends AnyResource> extends Viewed<
	PersonOf<R>,
	RecordOf<R['schema']>
> {
	readonly on: 'list' | 'detail' | AnyAction;
	readonly available?: { readonly [action in string]?: Availability };
	readonly choices?: { readonly [field in string]?: Offers };
	readonly records?: typeof Listed.Type;
	readonly lists?: readonly string[];
	readonly withheld?: readonly string[];
	readonly locked?: readonly string[];
}

export const responseKindOf = ({ answer }: AnyAction): Response['kind'] =>
	answer ? 'modal' : 'message';

const linked = (links: readonly Target[]) => links.length > 0 && { links };

const MAIN = 'main';

const placedIn = (sections: readonly Section[], id: string) =>
	sections.find(({ fields }) => fields.includes(id))?.title ?? MAIN;

const groupsOf = (sections: readonly Section[], shown: ReadonlyArray<typeof Shown.Type>) => {
	const groups = [MAIN, ...sections.map(({ title }) => title)].filter((group) =>
		shown.some(({ placement }) => placement === group)
	);
	return groups.length > 1 && { groups };
};

export const screenOf = <R extends AnyResource>(
	panel: AnyPanel,
	resource: R,
	{
		on,
		person,
		values,
		available = {},
		choices = {},
		records,
		lists,
		withheld,
		locked
	}: ScreenCase<R>
): Description => {
	const viewer = { person, holds: () => true, now: Date.now() };
	const seen = seenBy(resource, person, closedTo(resource, viewer));
	const read = (id: string) => fieldOf(id, resource.schema.fields[id] ?? Schema.Never);

	const { schema } = resource;
	const form = on === 'list' || on === 'detail' ? undefined : on;
	const inputs = form ? inputsOf(form, schema).map(({ id }) => id) : [];
	const chosen = { ...withUnfilled(schema, values, inputs), ...form?.sets };
	const unused = unusedIn(schema, chosen);
	const needed = neededIn(schema, chosen);
	const asked = on === resource.create ? requiredIn(schema, chosen) : [];
	const isAbsent = (id: string) =>
		unused.has(id) && on !== 'list' && (form !== undefined || isEmptyAt(schema, id, chosen[id]));

	const show = (field: Field, placement: string, open: boolean) => {
		const { id, title, kind, relation, texts } = field;
		const access = accessAfter(
			resource,
			id,
			{ person, values },
			{ record: values, withheld, locked }
		);
		const offers = open ? choices[id] : undefined;
		const isLeftOut = open && on === resource.create && staysClosed(resource, person, id);
		return access === 'hidden' || isLeftOut || isAbsent(id)
			? []
			: [
					{
						id,
						title,
						kind,
						...(texts.length > 0 && {
							languages: texts.flatMap(({ language }) => language?.code ?? [])
						}),
						...(field.choices.length > 0 && {
							labels: Object.fromEntries(
								field.choices.map((choice) => [choice, labelOf(field, choice)])
							)
						}),
						placement,
						access: open ? access : ('readOnly' as const),
						optional:
							open && (asked.includes(id) ? read(id) : field).optional && !needed.includes(id),
						sortable: on === 'list' && seen.sorts.includes(id),
						relation:
							panel.resources.find(({ schema }) => schema === relation)?.resourceName ?? null,
						choices: open ? (offers?.entries.map(({ id }) => id) ?? field.choices) : [],
						allChoices: offers?.complete ?? true
					}
				];
	};

	const offered = (action: AnyAction) => {
		const answer = available[action.actionName] ?? { _tag: 'Absent' };
		return {
			name: action.actionName,
			context: action.on ? 'record' : 'none',
			availability: ({ Open: 'open', Blocked: 'blocked', Absent: 'absent' } as const)[answer._tag],
			reason: answer._tag === 'Blocked' ? answer.reason._tag : null,
			lens: null,
			answers: responseKindOf(action)
		} as const;
	};

	const recordLinks = () =>
		'id' in values
			? linksOn(
					resource,
					values,
					(id) =>
						accessAfter(resource, id, { person, values }, { record: values, withheld, locked }) ===
						'hidden'
				)
			: [];

	const place = {
		resource: resource.resourceName,
		name: null,
		lenses: [],
		metrics: [],
		lists: [],
		records: null
	};
	if (on === 'list')
		return Description.cases.Screen.make({
			...place,
			operation: on,
			fields: resource.list.flatMap((id) => show(read(id), 'column', false)),
			actions: actionsOf(resource).map(offered),
			...linked([...linksOf(resource), ...recordLinks()]),
			filters: seen.filters,
			records: records ?? null
		});
	const sections = sectionsOn(resource, form);
	if (on === 'detail') {
		const fields = resource.detail.flatMap((id) => show(read(id), placedIn(sections, id), false));
		return Description.cases.Screen.make({
			...place,
			operation: on,
			fields,
			...groupsOf(sections, fields),
			actions: actionsOf(resource)
				.filter((action) => action.on)
				.map(offered),
			...linked(recordLinks()),
			filters: [],
			lists: listsFor(resource, person)
				.filter(({ name }) => lists?.includes(name) ?? true)
				.map(({ name, resource: other, through }) => ({
					name,
					resource: other.resourceName,
					through,
					fields: seenBy(other, person).list.filter((field) => field !== through)
				}))
		});
	}
	const fields = [
		...on.shows.flatMap((id) => show(read(id), placedIn(sections, id), false)),
		...inputsOf(on, resource.schema).flatMap((input) =>
			show(input, placedIn(sections, input.id), true)
		)
	];
	return Description.cases.Screen.make({
		...place,
		operation: on === resource.create ? 'create' : on === resource.update ? 'update' : 'action',
		name: on.actionName,
		fields,
		...groupsOf(sections, fields),
		actions: [],
		filters: []
	});
};

export const dashboardScreenOf = (
	{ dashboardName }: AnyDashboard,
	metrics: readonly string[]
): Description =>
	Description.cases.Screen.make({
		resource: dashboardName,
		operation: 'dashboard',
		name: null,
		fields: [],
		actions: [],
		filters: [],
		lenses: [],
		metrics,
		lists: [],
		records: null
	});
