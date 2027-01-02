import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	actionsOf,
	CHECKED,
	chosenFrom,
	copiedFrom,
	fieldOf,
	inLanguage,
	inputOutlinesOf,
	inputsOf,
	languageOf,
	lensOn,
	narrowedOf,
	ownListsOf,
	outlineOf,
	ownerOf,
	partAt,
	pathOf,
	RECORD_OF_PART,
	shownIn,
	textsOf,
	typeFor,
	withMark,
	type AnyAction,
	type AnyPanel,
	type AnyResource,
	type Asked,
	type Field,
	type FieldOf,
	type FieldOutline,
	type Language,
	type Mistake,
	type RecordOf,
	type Size,
	type StoredFile
} from '#repo/core/internal';
import type { Clash } from '#repo/components/internal';
import type { ReadChoices } from './choices.ts';
import { Columns } from './parts.ts';
import { PartsTable } from './held-parts.ts';
import type { FieldType, FileOf, Filtered, HrefOf, IsArchived, Note, Told, Offer } from './type.ts';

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
	readonly hrefOf?: HrefOf | undefined;
	readonly isArchived?: IsArchived | undefined;
}

interface OnPage<Value, Msg, R> extends Given<Value> {
	readonly fileOf?: FileOf<Msg, R> | undefined;
}

interface Entry<Msg> extends Note {
	readonly id: string;
	readonly form?: string;
	readonly drafts: Drafts;
	readonly record?: Stored;
	readonly label?: string | undefined;
	readonly optional?: boolean;
	readonly missing?: boolean;
	readonly readOnly?: boolean;
	readonly busy?: boolean;
	readonly autofocus?: boolean;
	readonly keeps?: boolean;
	readonly offer?: Offer | undefined;
	readonly clash?: Clash<Msg> | undefined;
	readonly told?: readonly Told[];
	readonly list?: string;
	readonly other?: string | undefined;
	readonly onChange: (draft: string, label?: string) => Msg;
	readonly onOpen?: () => Msg;
	readonly onKept?: (keys: readonly string[]) => Msg;
}

type Drafts = Readonly<Record<string, string>>;
type Stored = Readonly<Record<string, unknown>> | undefined;

interface BoundField<Value> extends Field {
	readonly size: Size;
	readonly width: number;
	readonly align: 'end' | undefined;
	readonly wholeRow: boolean;
	readonly texts: readonly AnyBoundField[];
	readonly columns: readonly AnyBoundField[];
	readonly langOf: (text: string) => string | undefined;
	readonly empty: string;
	readonly invalid: string;
	readonly followed: (
		drafts: Drafts,
		record?: Stored
	) => {
		readonly follows: Readonly<Record<string, Schema.Json>> | undefined;
		readonly lead: string | undefined;
		readonly waitsFor: string | undefined;
		readonly loads: boolean;
	};
	readonly changeOf: (before: unknown, after: unknown) => readonly [before: string, after: string];
	readonly tells: (before: unknown, after: unknown) => string | undefined;
	readonly skeleton: FieldType<Value>['skeleton'];
	readonly cell: <Msg>(h: Html.H<Msg>, given: Given<Value>) => View.Content<Msg>;
	readonly display: <Msg, R = never>(
		h: Html.H<Msg>,
		given: OnPage<Value, Msg, R>
	) => View.Content<Msg, R>;
	readonly text: (given: Given<Value>) => string;
	readonly textOf: (draft: string, label?: string) => string;
	readonly input: <Msg>(h: Html.H<Msg>, entry: Entry<Msg>) => View.Content<Msg, ReadChoices>;
	readonly preload: (() => Promise<void>) | undefined;
	readonly waits: boolean;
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
type EachText<Value> = Value extends Readonly<Record<string, string | undefined>> ? string : Value;
type Lacking<Values, All> = {
	[Id in keyof Values]-?: [EachText<NonNullable<Values[Id]>>] extends [All] ? never : Id;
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

const holdsNothing = (value: object) => {
	const held = Object.values(value);
	return Array.isArray(value)
		? held.length === 0
		: held.length > 0 && held.every((text) => text === '');
};

const isEmpty = (value: unknown) =>
	value === null ||
	value === undefined ||
	value === '' ||
	(typeof value === 'object' && holdsNothing(value));

const NOTHING = '-';

const none = <Msg>(h: Html.H<Msg>, { whenEmpty = NOTHING }: Pick<Field, 'whenEmpty'>) =>
	h.span.class('text-muted-foreground').children(whenEmpty);

const inEachLanguage = (
	field: Field,
	texts: readonly AnyBoundField[],
	displayAll: FieldType<unknown>['displayAll']
): Pick<AnyBoundField, 'text' | 'cell' | 'display'> => {
	const languages = texts.flatMap(({ language }) => language ?? []);
	const shownOf = (given: Given<unknown>) => {
		const shown = shownIn(languages, given.value);
		const text = texts.find(({ language }) => language === shown?.language);
		return shown && text && { ...shown, text, given: { ...given, value: shown.text } };
	};
	return {
		text: (given) => {
			const shown = shownOf(given);
			return shown ? withMark(shown.text.text(shown.given), shown.mark) : '';
		},
		cell: (h, given) => {
			const shown = shownOf(given);
			if (!shown) return none(h, field);
			const { language, mark, text } = shown;
			return h.div
				.class('flex min-w-0 gap-1')
				.children(
					h.div.class('min-w-0').attr('lang', language.code).children(text.cell(h, shown.given)),
					mark !== undefined &&
						h.span.class('shrink-0 font-normal text-muted-foreground').children(mark)
				);
		},
		display: (h, given) => {
			if (!shownOf(given)) return none(h, field);
			const each = languages.map((language) => ({
				language,
				text: shownIn([language], given.value)?.text ?? ''
			}));
			return displayAll
				? displayAll(h, field, each)
				: Columns(h, each, (value, index) =>
						texts[index]?.display(h, { ...given, value, fileOf: undefined })
					);
		}
	};
};

export const bindField = <Value>(
	types: FieldTypes,
	field: Field,
	resource = '',
	others: Bound = {},
	named: readonly Language[] = [],
	target?: string,
	bindColumn = (column: Field, others: Bound): AnyBoundField =>
		bindField<unknown>(types, column, resource, others),
	leadOf = (id: string) => id
): BoundField<Value> => {
	const type = typeFor(types, field);
	const { language, relation, title } = field;
	const texts = field.texts.map((text) => bindField<unknown>(types, text, resource, others));
	const within: Bound = {};
	const columns = (field.parts?.fields ?? []).map(
		(column) => (within[column.id] = bindColumn(column, within))
	);
	const ofTexts = field.texts.flatMap(({ language }) => language ?? []);
	const languages = relation && field.kind !== 'relations' ? named : ofTexts;
	const langOf = (text: string) => language?.code ?? languageOf(languages, text)?.code;
	const shownOf = ({
		value,
		label = '',
		now,
		record = '',
		linked = false,
		hrefOf,
		isArchived
	}: Given<Value>) => ({
		field,
		value,
		label,
		now,
		record,
		linked,
		target,
		languages: named,
		hrefOf,
		isArchived
	});
	const draw =
		(how: 'cell' | 'display') =>
		<Msg>(h: Html.H<Msg>, given: Given<Value>): View.Content<Msg> => {
			if (isEmpty(given.value)) return none(h, field);
			const drawn = type[how](h, shownOf(given));
			const lang = relation && langOf(given.label ?? '');
			return lang === undefined
				? drawn
				: h.div.class('contents').attr('lang', lang).children(drawn);
		};
	const textOf = (draft: string, label = '') => {
		const value = type.parse(draft, field);
		return isEmpty(value) ? '' : type.text(shownOf({ value: value as Plain<Value>, label }));
	};
	const followed: BoundField<Value>['followed'] = (drafts, record = {}) => {
		const { offered = false } = field;
		const isAsked = (id: string) => !offered || id in drafts;
		if (field.follows.some((id) => !isAsked(id) && record[id] === undefined))
			return { follows: undefined, lead: undefined, waitsFor: undefined, loads: false };
		const missing = field.follows.find((id) => isAsked(id) && !drafts[id]);
		const lead = missing && leadOf(missing);
		const valueOf = (id: string) => {
			const draft = drafts[id] ?? '';
			return isAsked(id) ? (others[id]?.parse(draft) ?? draft) : record[id];
		};
		return {
			follows: Object.fromEntries([
				...field.follows.map((id) => [id, valueOf(id) as Schema.Json] as const),
				...(offered ? ['id', RECORD_OF_PART] : []).flatMap((key) => {
					const id = record[key];
					return typeof id === 'string' ? [[key, id] as const] : [];
				})
			]),
			lead,
			waitsFor: lead && (others[lead]?.title ?? lead),
			loads: !!lead && !!drafts[lead]
		};
	};
	const changed = (value: unknown) =>
		shownOf({ value: value as Plain<Value>, label: field.relation ? String(value) : '' });
	const bound: BoundField<Value> = {
		...field,
		texts,
		columns,
		langOf,
		size: type.size,
		width: type.width ?? USUAL_WIDTH,
		align: type.align,
		wholeRow: type.wholeRow ?? type.size !== 'short',
		empty: !isEmpty(field.initial)
			? type.draft(field.initial, field)
			: field.nullable || field.madeOnSave
				? ''
				: (type.empty ?? ''),
		invalid: type.invalid ?? `Enter a valid ${inLanguage(title.toLowerCase(), language)}.`,
		followed,
		changeOf: (before, after) => {
			const known = !isEmpty(before) && !isEmpty(after);
			if (known && type.change) return type.change(changed(before), changed(after));
			const { whenEmpty = NOTHING } = field;
			const [from = whenEmpty, to = whenEmpty] = [before, after].map((value) =>
				isEmpty(value) ? whenEmpty : type.text(changed(value))
			);
			return [from, to];
		},
		tells: (before, after) => {
			if (type.told) return type.told(!isEmpty(before), !isEmpty(after));
			const lists = [before, after].map((value) => (isEmpty(value) ? [] : value));
			const [from, to] = lists.map(changed);
			return from && to && lists.every(Array.isArray) ? type.tells?.(from, to) : undefined;
		},
		skeleton: type.skeleton,
		text: (given) => (isEmpty(given.value) ? '' : type.text(shownOf(given))),
		cell: draw('cell'),
		display: (h, given) =>
			field.kind === 'file' && given.fileOf && !isEmpty(given.value)
				? given.fileOf(given.value as StoredFile, '', field.as)
				: draw('display')(h, given),
		textOf,
		input: (
			h,
			{
				drafts,
				record,
				label = '',
				optional = field.optional,
				missing = false,
				readOnly = false,
				busy = false,
				autofocus = false,
				keeps = false,
				form = '',
				list,
				...entry
			}
		) => {
			const draft = drafts[field.id] ?? '';
			const id = list === undefined ? field.id : pathOf(list, field.id);
			return type.input(h, {
				...entry,
				...followed(drafts, record),
				field: { ...field, id, optional },
				lang: langOf(label),
				languages: named.map(({ code, name }) => ({ code, name })),
				missing,
				resource,
				form,
				draft,
				get text() {
					return textOf(draft, label);
				},
				label,
				readOnly,
				busy,
				autofocus,
				holds: !isEmpty(record?.[field.id]),
				keeps
			});
		},
		preload: async () => type.preload?.(field),
		waits: type.waits === true,
		filter: (h, filtered) =>
			type.filter?.(h, { ...filtered, field } as Filtered<never, unknown>) ?? null,
		draft: (value) => (isEmpty(value) ? '' : type.draft(value, field)),
		parse: (draft) => type.parse(draft, field) as Plain<Value> | undefined
	};
	if (field.parts)
		return {
			...bound,
			display: (h, given) =>
				isEmpty(given.value) ? none(h, field) : PartsTable(h, field, columns, given)
		};
	return ofTexts.length > 0
		? { ...bound, wholeRow: true, ...inEachLanguage(field, texts, type.displayAll) }
		: bound;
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
		const isChosen =
			field.relation !== undefined || ['country', 'choices', 'tags'].includes(field.kind);
		if (isFilter && !type.filter && !isChosen)
			refuse(field.id, 'is a filter, and its field type has none');
		if (field.kind === 'relations' && field.follows.length > 0)
			refuse(field.id, 'holds a list of references, so it cannot follow another field');
		for (const followed of field.follows.concat(field.from ?? []))
			if (!(followed in schema.fields) && !fields.some(({ id }) => id === followed))
				refuse(field.id, `follows ${followed}, which is no field`);
	}
};

const checkPanel = (panel: AnyPanel, types: FieldTypes) => {
	for (const resource of panel.resources.flatMap((each) => [each, ...ownListsOf(each)])) {
		checkAll(
			types,
			resource,
			outlinesOf(resource).map((field) => outlineOf(...field))
		);
		checkAll(
			types,
			resource,
			[resource, ...narrowedOf(resource).map((lens) => lensOn(resource, lens))]
				.flatMap(filtersIn)
				.map((filter) => outlineOf(...filter)),
			true
		);
		for (const action of actionsOf(resource))
			checkAll(types, resource, inputOutlinesOf(action, resource.schema));
	}
};

const entryAt = ({ title }: Field, path: string): Field => ({
	...fieldOf(path, Schema.String),
	title: `${title}, ${partAt(path)}`
});

const targetIn = ({ resources }: AnyPanel, { relation }: Field) =>
	resources.find(({ schema }) => relation !== undefined && schema === relation);

const outlinesOf = (resource: AnyResource) => {
	const { schema, title, subtitle = title, list, detail } = resource;
	const shows = actionsOf(resource).flatMap((action) => action.shows);
	const ids = new Set([
		title,
		subtitle,
		...list,
		...detail,
		...shows,
		...narrowedOf(resource).flatMap(({ list }) => list ?? [])
	]);
	return [...ids].map((id) => [id, schema.fields[id] ?? Schema.Never] as const);
};

const filtersIn = (resource: AnyResource) =>
	resource.filters.flatMap((id) => {
		const chosen = chosenFrom(resource, id);
		return chosen ? [[id, chosen] as const] : [];
	});

export const bindFields = <P extends AnyPanel, T extends FieldTypes>(
	panel: P,
	types: T & DrawsAll<P, T>
) => {
	if (CHECKED) checkPanel(panel, types);
	const bind = (resource: AnyResource, field: Field, others?: Bound): AnyBoundField => {
		const { resourceName } = resource;
		const target = targetIn(panel, field);
		const named = textsOf(target?.schema.fields[target.title]);
		return bindField<unknown>(
			types,
			field,
			resourceName,
			others,
			named,
			target?.resourceName,
			(column, others) => bind(resource, column, others),
			(id) => copiedFrom(resource.schema, id)?.[0] ?? id
		);
	};
	const bindAll = (resource: AnyResource, fields: readonly Field[]) => {
		const bound: Bound = {};
		for (const field of fields) bound[field.id] = bind(resource, field, bound);
		return bound;
	};
	const shown = memoize((resource: AnyResource) =>
		bindAll(
			resource,
			outlinesOf(resource).map((field) => fieldOf(...field))
		)
	);
	const drawn = (resource: AnyResource, id: string) =>
		shown(resource)[id] ?? bind(resource, fieldOf(id, resource.schema.fields[id] ?? Schema.Never));
	const draws = (resource: AnyResource) => (id: string) => {
		try {
			return !!drawn(resource, id);
		} catch {
			return false;
		}
	};
	const filters = memoize((resource: AnyResource) =>
		bindAll(
			resource,
			filtersIn(resource).map((filter) => fieldOf(...filter))
		)
	);
	const asked = memoize((resource: AnyResource) =>
		memoize((action: AnyAction) => bindAll(resource, inputsOf(action, resource.schema)))
	);
	const fieldAt = (resource: AnyResource, path: string) => {
		const id = ownerOf(resource.schema.fields, path);
		const field = drawn(resource, id);
		if (field.kind === 'entries' && path !== id) return bind(resource, entryAt(field, path));
		const [, , inner, ...within] = path.split('.');
		const column = field.columns.find((column) => column.id === inner);
		const text = column ? [inner, ...within].join('.') : path;
		const among = column ?? field;
		return among.texts.find(({ id }) => id === text) ?? among;
	};
	return {
		field: fieldAt,
		of: <R extends ResourceOf<P>>(resource: R) =>
			shown(resource) as {
				readonly [Id in Listed<R>]: BoundField<RecordOf<R['schema']>[Id]>;
			},
		filters,
		draws,
		load: async (resource: AnyResource, ids?: readonly string[]) => {
			const all = ids?.map((id) => fieldAt(resource, id)) ?? [
				...Object.keys(resource.schema.fields)
					.filter(draws(resource))
					.map((id) => drawn(resource, id)),
				...actionsOf(resource)
					.map(asked(resource))
					.flatMap(Object.values<AnyBoundField>)
			];
			const each = all.flatMap((field) => [field, ...field.columns]);
			await Promise.all(each.map((field) => typeFor(types, field).load?.()));
		},
		inputs: <R extends ResourceOf<P>, A extends ActionOf<R>>(resource: R, action: A) =>
			asked(resource)(action) as {
				readonly [Id in keyof InputsOf<A>]: BoundField<InputsOf<A>[Id]>;
			}
	};
};
