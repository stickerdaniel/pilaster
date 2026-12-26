import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	actionsOf,
	fieldOf,
	filterSchemaOf,
	inputOutlinesOf,
	inputsOf,
	outlineOf,
	typeFor,
	type AnyAction,
	type AnyPanel,
	type AnyResource,
	type Asked,
	type Field,
	type FieldOf,
	type FieldOutline,
	type Mistake,
	type RecordOf,
	type Size
} from '#repo/core';
import type { Remedy } from '#repo/components';
import type { ReadChoices } from './choices.ts';
import type { FieldType, Filtered, Note } from './type.ts';

export interface FieldTypes {
	readonly [name: string]: FieldType<unknown>;
}

type Plain<Value> = Value extends string
	? string
	: Value extends number
		? number
		: Value extends boolean
			? boolean
			: Value;

interface Given<Value> {
	readonly value: Plain<Value>;
	readonly label?: string | undefined;
	readonly now?: number | undefined;
	readonly record?: string;
	readonly linked?: boolean;
}

interface Entry<Msg> extends Note {
	readonly id: string;
	readonly form?: string;
	readonly drafts: Drafts;
	readonly label?: string | undefined;
	readonly optional?: boolean;
	readonly readOnly?: boolean;
	readonly busy?: boolean;
	readonly autofocus?: boolean;
	readonly remedy?: Remedy<Msg> | undefined;
	readonly onChange: (draft: string, label?: string) => Msg;
}

type Drafts = Readonly<Record<string, string>>;

interface BoundField<Value> extends Field {
	readonly size: Size;
	readonly width: number;
	readonly wholeRow: boolean;
	readonly empty: string;
	readonly invalid: string;
	readonly followed: (drafts: Drafts) => {
		readonly follows: Readonly<Record<string, Schema.Json>>;
		readonly waitsFor: string | undefined;
	};
	readonly changeOf: (before: unknown, after: unknown) => readonly [before: string, after: string];
	readonly skeleton: FieldType<Value>['skeleton'];
	readonly cell: <Msg>(h: Html.H<Msg>, given: Given<Value>) => View.Content<Msg>;
	readonly display: <Msg>(h: Html.H<Msg>, given: Given<Value>) => View.Content<Msg>;
	readonly text: (given: Given<Value>) => string;
	readonly textOf: (draft: string, label?: string) => string;
	readonly input: <Msg>(h: Html.H<Msg>, entry: Entry<Msg>) => View.Content<Msg, ReadChoices>;
	readonly filter: <Msg>(
		h: Html.H<Msg>,
		filtered: Omit<Filtered<Msg, NonNullable<Value>>, 'field'>
	) => View.Content<Msg> | null;
	readonly draft: (value: Plain<Value>) => string;
	readonly parse: (draft: string) => Plain<Value> | undefined;
}

type ResourceOf<P extends AnyPanel> = P['resources'][number];
type ActionOf<R extends AnyResource> = Extract<
	R['create'] | R['update'] | R['actions'][number],
	AnyAction
>;
type Listed<R extends AnyResource> = Extract<
	(R['list'] | R['detail'] | R['filters'])[number],
	FieldOf<R['schema']>
>;
type InputsOf<A extends AnyAction> = Required<Asked<A['command'], A['given']>>;

type Drawable<T> = {
	[Name in keyof T]: T[Name] extends FieldType<infer Value> ? Value : never;
}[keyof T];
type Lacking<Values, All> = {
	[Id in keyof Values]: [NonNullable<Values[Id]>] extends [All] ? never : Id;
}[keyof Values];
type InInputs<A, All> = A extends AnyAction ? Lacking<InputsOf<A>, All> : never;
type InResource<R, All> = R extends AnyResource
	? Lacking<Pick<RecordOf<R['schema']>, Listed<R>>, All> | InInputs<ActionOf<R>, All>
	: never;

export type DrawsAll<P extends AnyPanel, T> = [InResource<ResourceOf<P>, Drawable<T>>] extends [
	never
]
	? unknown
	: Mistake<`The registry has no field type for ${Extract<InResource<ResourceOf<P>, Drawable<T>>, string>}`>;

class FieldUnfit extends Schema.TaggedError<FieldUnfit>()('FieldUnfit', {
	resource: Schema.String,
	field: Schema.String,
	reason: Schema.String
}) {
	override get message() {
		return `The field ${this.field} of ${this.resource} ${this.reason}.`;
	}
}

export type AnyBoundField = BoundField<unknown>;
type Bound = Record<string, AnyBoundField>;

const USUAL_WIDTH = 150;

const isEmpty = (value: unknown) => value === null || value === undefined || value === '';

export const bindField = <Value>(
	types: FieldTypes,
	field: Field,
	resource = '',
	others: Bound = {}
): BoundField<Value> => {
	const type = typeFor(types, field);
	const shownOf = ({ value, label = '', now, record = '', linked = false }: Given<Value>) => ({
		field,
		value,
		label,
		now,
		record,
		linked
	});
	const draw =
		(how: 'cell' | 'display') =>
		<Msg>(h: Html.H<Msg>, given: Given<Value>): View.Content<Msg> =>
			isEmpty(given.value)
				? h.span.class('text-muted-foreground').children('-')
				: type[how](h, shownOf(given));
	const textOf = (draft: string, label = '') => {
		const value = type.parse(draft);
		return isEmpty(value) ? '' : type.text(shownOf({ value: value as Plain<Value>, label }));
	};
	const followed: BoundField<Value>['followed'] = (drafts) => {
		const missing = field.follows.find((id) => !drafts[id]);
		return {
			follows: Object.fromEntries(
				field.follows.map((id) => {
					const draft = drafts[id] ?? '';
					return [id, (others[id]?.parse(draft) ?? draft) as Schema.Json];
				})
			),
			waitsFor: missing === undefined ? undefined : (others[missing]?.title ?? missing)
		};
	};
	const changed = (value: unknown) =>
		shownOf({ value: value as Plain<Value>, label: field.relation ? String(value) : '' });
	return {
		...field,
		size: type.size,
		width: type.width ?? USUAL_WIDTH,
		wholeRow: type.wholeRow ?? type.size !== 'short',
		empty: !isEmpty(field.initial)
			? type.draft(field.initial)
			: field.nullable || field.madeOnSave
				? ''
				: (type.empty ?? ''),
		invalid: type.invalid ?? `Enter a valid ${field.title.toLowerCase()}.`,
		followed,
		changeOf: (before, after) => {
			const known = !isEmpty(before) && !isEmpty(after);
			if (known && type.change) return type.change(changed(before), changed(after));
			const [from = '-', to = '-'] = [before, after].map((value) =>
				isEmpty(value) ? '-' : type.text(changed(value))
			);
			return [from, to];
		},
		skeleton: type.skeleton,
		text: (given) => (isEmpty(given.value) ? '' : type.text(shownOf(given))),
		cell: draw('cell'),
		display: draw('display'),
		textOf,
		input: (
			h,
			{
				drafts,
				label = '',
				optional = field.optional,
				readOnly = false,
				busy = false,
				autofocus = false,
				form = '',
				...entry
			}
		) => {
			const draft = drafts[field.id] ?? '';
			return type.input(h, {
				...entry,
				...followed(drafts),
				field: { ...field, optional },
				resource,
				form,
				draft,
				text: textOf(draft, label),
				label,
				readOnly,
				busy,
				autofocus
			});
		},
		filter: (h, filtered) =>
			type.filter?.(h, { ...filtered, field } as Filtered<never, unknown>) ?? null,
		draft: (value) => (isEmpty(value) ? '' : type.draft(value)),
		parse: (draft) => type.parse(draft) as Plain<Value> | undefined
	};
};

const checkAll = (
	types: FieldTypes,
	{ resourceName, schema }: AnyResource,
	fields: readonly FieldOutline[],
	isFilter = false
) => {
	const refuse = (field: string, reason: string) => {
		throw new FieldUnfit({ resource: resourceName, field, reason });
	};
	for (const field of fields) {
		const type = typeFor(types, field);
		if (isFilter && !type.filter) refuse(field.id, 'is a filter, and its field type has none');
		for (const followed of field.follows)
			if (!(followed in schema.fields) && !fields.some(({ id }) => id === followed))
				refuse(field.id, `follows ${followed}, which is no field`);
	}
};

const bindAll = (
	types: FieldTypes,
	{ resourceName }: AnyResource,
	fields: readonly Field[]
): Bound => {
	const bound: Bound = {};
	for (const field of fields) bound[field.id] = bindField(types, field, resourceName, bound);
	return bound;
};

const shownIn = (resource: AnyResource) => {
	const { schema, title, list, detail } = resource;
	const shows = actionsOf(resource).flatMap((action) => action.shows);
	const ids = new Set([title, ...list, ...detail, ...shows]);
	return [...ids].map((id) => [id, schema.fields[id] ?? Schema.Never] as const);
};

const filtersIn = (resource: AnyResource) =>
	resource.filters.map((id) => [id, filterSchemaOf(resource, id)] as const);

export const bindFields = <P extends AnyPanel, T extends FieldTypes>(
	panel: P,
	types: T & DrawsAll<P, T>
) => {
	for (const resource of panel.resources) {
		checkAll(
			types,
			resource,
			shownIn(resource).map((field) => outlineOf(...field))
		);
		checkAll(
			types,
			resource,
			filtersIn(resource).map((filter) => outlineOf(...filter)),
			true
		);
		for (const action of actionsOf(resource))
			checkAll(types, resource, inputOutlinesOf(action, resource.schema));
	}
	const shown = memoize((resource: AnyResource) =>
		bindAll(
			types,
			resource,
			shownIn(resource).map((field) => fieldOf(...field))
		)
	);
	const filters = memoize((resource: AnyResource) =>
		bindAll(
			types,
			resource,
			filtersIn(resource).map((filter) => fieldOf(...filter))
		)
	);
	const asked = memoize((resource: AnyResource) =>
		memoize((action: AnyAction) => bindAll(types, resource, inputsOf(action, resource.schema)))
	);
	return {
		of: <R extends ResourceOf<P>>(resource: R) =>
			shown(resource) as {
				readonly [Id in Listed<R>]: BoundField<RecordOf<R['schema']>[Id]>;
			},
		filters,
		inputs: <R extends ResourceOf<P>, A extends ActionOf<R>>(resource: R, action: A) =>
			asked(resource)(action) as {
				readonly [Id in keyof InputsOf<A>]: BoundField<InputsOf<A>[Id]>;
			}
	};
};
