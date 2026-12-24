import * as Schema from 'effect/Schema';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	actionsOf,
	fieldOf,
	inputsOf,
	typeFor,
	type AnyAction,
	type AnyPanel,
	type AnyResource,
	type Asked,
	type Field,
	type FieldOf,
	type Mistake,
	type RecordOf
} from '#repo/core';
import type { Choices, ReadChoices } from './choices.ts';
import type { FieldType, Filtered, Note } from './type.ts';

interface FieldTypes {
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
}

interface Entry<Msg> extends Note {
	readonly id: string;
	readonly drafts: Readonly<Record<string, string>>;
	readonly label?: string | undefined;
	readonly kept?: Choices['entries'];
	readonly readOnly?: boolean;
	readonly busy?: boolean;
	readonly autofocus?: boolean;
	readonly onChange: (draft: string) => Msg;
}

interface BoundField<Value> extends Field {
	readonly skeleton: FieldType<Value>['skeleton'];
	readonly cell: <Msg>(h: Html.H<Msg>, given: Given<Value>) => View.Content<Msg>;
	readonly display: <Msg>(h: Html.H<Msg>, given: Given<Value>) => View.Content<Msg>;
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

type DrawsAll<P extends AnyPanel, T> = [InResource<ResourceOf<P>, Drawable<T>>] extends [never]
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

type Bound = Record<string, BoundField<unknown>>;

const isEmpty = (value: unknown) => value === null || value === undefined || value === '';

export const bindField = <Value>(
	types: FieldTypes,
	field: Field,
	resource = '',
	others: Bound = {}
): BoundField<Value> => {
	const type = typeFor(types, field);
	const shownOf = ({ value, label = '', now, record = '' }: Given<Value>) => ({
		field,
		value,
		label,
		now,
		record
	});
	const draw =
		(how: 'cell' | 'display') =>
		<Msg>(h: Html.H<Msg>, given: Given<Value>): View.Content<Msg> =>
			isEmpty(given.value)
				? h.span.class('text-muted-foreground').children('-')
				: type[how](h, shownOf(given));
	const textOf = (draft: string, label = '') => {
		const value = type.parse(draft);
		return isEmpty(value) ? '' : type.text({ field, value, label, now: undefined, record: '' });
	};
	return {
		...field,
		skeleton: type.skeleton,
		cell: draw('cell'),
		display: draw('display'),
		textOf,
		input: (
			h,
			{ drafts, label = '', kept = [], readOnly = false, busy = false, autofocus = false, ...entry }
		) => {
			const draft = drafts[field.id] ?? '';
			const missing = field.follows.find((id) => !drafts[id]);
			return type.input(h, {
				...entry,
				field,
				resource,
				draft,
				text: textOf(draft, label),
				label,
				kept,
				readOnly,
				busy,
				autofocus,
				follows: Object.fromEntries(
					field.follows.map((id) => {
						const draft = drafts[id] ?? '';
						return [id, (others[id]?.parse(draft) ?? draft) as Schema.Json];
					})
				),
				waitsFor: missing === undefined ? undefined : (others[missing]?.title ?? missing)
			});
		},
		filter: (h, filtered) =>
			type.filter?.(h, { ...filtered, field } as Filtered<never, unknown>) ?? null,
		draft: (value) => (isEmpty(value) ? '' : type.draft(value)),
		parse: (draft) => type.parse(draft) as Plain<Value> | undefined
	};
};

const bindAll = (
	types: FieldTypes,
	{ resourceName, schema, filters }: AnyResource,
	fields: readonly Field[]
) => {
	const bound: Bound = {};
	const refuse = (field: string, reason: string) => {
		throw new FieldUnfit({ resource: resourceName, field, reason });
	};
	for (const field of fields) {
		bound[field.id] = bindField(types, field, resourceName, bound);
		if (filters.includes(field.id) && !typeFor(types, field).filter)
			refuse(field.id, 'is a filter, and its field type has none');
		for (const followed of field.follows)
			if (!(followed in schema.fields) && !fields.some(({ id }) => id === followed))
				refuse(field.id, `follows ${followed}, which is no field`);
	}
	return bound;
};

export const bindFields = <P extends AnyPanel, T extends FieldTypes>(
	panel: P,
	types: T & DrawsAll<P, T>
) => {
	const shown = new Map<AnyResource, Bound>();
	const asked = new Map<AnyAction, Bound>();
	for (const resource of panel.resources) {
		const { schema, list, detail, filters } = resource;
		const actions = actionsOf(resource);
		const ids = new Set([...list, ...detail, ...filters, ...actions.flatMap(({ shows }) => shows)]);
		const fields = [...ids].map((id) => fieldOf(id, schema.fields[id] ?? Schema.Never));
		shown.set(resource, bindAll(types, resource, fields));
		for (const action of actions)
			asked.set(action, bindAll(types, resource, inputsOf(action, schema)));
	}
	return {
		of: <R extends ResourceOf<P>>(resource: R) =>
			shown.get(resource) as {
				readonly [Id in Listed<R>]: BoundField<RecordOf<R['schema']>[Id]>;
			},
		inputs: <A extends ActionOf<ResourceOf<P>>>(action: A) =>
			asked.get(action) as {
				readonly [Id in keyof InputsOf<A>]: BoundField<InputsOf<A>[Id]>;
			}
	};
};
