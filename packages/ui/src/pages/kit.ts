import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import { identity, memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import { UiSchema, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	accessAfter,
	actingOn,
	answersAfter,
	calendarFor,
	closedTo,
	fieldsOfWhere,
	filterableIn,
	hasRecordLinks,
	DUPLICATE,
	hides,
	holdsEntries,
	isOwn,
	leavesOut,
	lensOn,
	linesOf,
	linksOf,
	linksOn,
	marksArchived,
	mayCount,
	mayExport,
	mayShareViews,
	measuredBy,
	mayImport,
	listsFor,
	refusalText,
	mayHide,
	mayRead,
	mayShow,
	relationOf,
	mayUse,
	Opens,
	otherEndOf,
	ownFilterIn,
	partsIn,
	referencesIn,
	seenBy,
	mayCreate,
	staysClosed,
	storedIn,
	shapeFor,
	stateAvailability,
	takesHere,
	unusedValueOf,
	useIn,
	whereOf,
	wheresOf,
	withArticle,
	wordsOf,
	type Access,
	type AnyAction,
	type AnyDashboard,
	type AnyLens,
	type AnyMetric,
	type AnyPanel,
	type AnyResource,
	type Availability,
	type Found,
	type Period,
	type Right,
	type Row,
	type Shape
} from '#repo/core/internal';
import type { AnyBoundField, bindFields, FieldTypes } from '#repo/fields/internal';
import { pictureCells } from '../files/picture-cells.ts';
import { queriesOf } from '../resource/resource-queries.ts';
import type { Pages } from './desk.ts';
import { AskedExport } from './exporting.ts';
import { Choice } from './person-store.ts';
import type { RowTrend } from './row-trends.ts';
import { addressOf, dashboardTo, routeTo, type AnyRoutes } from './routes.ts';
import { applySaved, SavedChange } from './saved.ts';
import { Many } from './selection.ts';

export type AnyRow = Row<AnyResource> & {
	readonly seenAt?: { readonly [field in string]?: number };
	readonly secrets?: Found<AnyResource>['secrets'];
};

export type AnyFound = Found<AnyResource>;
export type Values = Readonly<Record<string, unknown>>;
export interface State {
	readonly record: object;
	readonly withheld?: readonly string[] | undefined;
	readonly locked?: readonly string[] | undefined;
}
export type Labels = Readonly<Record<string, string | undefined>>;

export const plainRow = (row: AnyRow): AnyRow =>
	Struct.pick(row, ['record', 'withheld', 'locked', 'labels', 'available', 'seenAt', 'secrets']);

export const AnyRow = Schema.Json as unknown as Schema.Codec<AnyRow, unknown>;

export const Before = Schema.Struct({
	row: AnyRow,
	changed: Schema.Array(Schema.String),
	says: Schema.String,
	isUnlinked: Schema.optional(Schema.Boolean)
});
export type Before = typeof Before.Type;

export interface NumberCard {
	readonly metric: AnyMetric;
	readonly through?: string;
	readonly startsWith?: Period;
	readonly as?: 'boolean';
}

export interface Carried {
	readonly brought: Readonly<Record<string, Values>>;
	readonly awaited: readonly string[];
}

export interface TypedAhead {
	readonly drafts: Readonly<Record<string, string>>;
	readonly labels: Readonly<Record<string, string>>;
	readonly suggested?: readonly string[];
	readonly carried?: Carried;
	readonly counted?: Pick<Carried, 'brought'> & { readonly values: Values };
}
export const TypedAhead = AnyRow as unknown as Schema.Codec<TypedAhead, unknown>;

export const PageEvents = UiSchema.TaggedEnum({
	Asked: {
		action: Schema.String,
		row: Schema.NullOr(AnyRow),
		many: Schema.optional(Many)
	},
	OpenedForm: {
		id: Schema.NullOr(Schema.String),
		typed: Schema.optional(TypedAhead),
		copied: Schema.optional(Schema.String)
	},
	Chose: { key: Schema.String, choice: Schema.NullOr(Choice) },
	Exported: { asked: AskedExport },
	Saved: {
		change: Schema.NullOr(SavedChange),
		before: Schema.optional(Before),
		opens: Schema.optional(Opens)
	}
});
export type PageEvents = typeof PageEvents.Type;

type Cell = <Msg>(
	h: Html.H<Msg>,
	shown: {
		readonly value: unknown;
		readonly label: string | undefined;
		readonly record: Values;
		readonly now: number;
	}
) => View.Content<Msg>;

export interface Setup {
	readonly panel: AnyPanel;
	readonly fieldTypes: FieldTypes;
	readonly bound: ReturnType<typeof bindFields<AnyPanel, FieldTypes>>;
	readonly routes: AnyRoutes;
	readonly personOf: (id: string) => unknown;
	readonly holds: (person: string) => (right: Right) => boolean;
	readonly cellsOf: (resourceName: string) => { readonly [field in string]?: Cell };
	readonly pagesOf: (resourceName: string) => Pages | undefined;
}

export interface Offer {
	readonly action: AnyAction;
	readonly reason: string | undefined;
}

export interface Aim {
	readonly row: AnyRow | null;
	readonly many: Many | null;
}

const MOST_AT_ONCE = 100;

const standsLast = ({ removes, archives, restores }: AnyAction) => removes || archives || restores;

export const weighs = ({ ask, archives, removes }: AnyAction) => ask && (archives || removes);

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const valuesOf = (record: object) => record as Values;
export const labelsOf = ({ labels }: Pick<AnyRow, 'labels'>) => labels as Labels;

export const viewerOf = ({ personOf, holds }: Setup, person: string) => ({
	person: personOf(person),
	holds: holds(person),
	now: Date.now()
});

const namesArchive = (wheres: readonly object[]) =>
	wheres.flatMap(fieldsOfWhere).includes('archived');

const listOf = (setup: Setup, whole: AnyResource, lens?: AnyLens) => {
	const { panel, personOf, holds } = setup;
	const resource = lens ? lensOn(whole, lens) : whole;
	const chosenIn = (person: string, filters: Values) =>
		Object.entries(filters).flatMap(([name, values]) => {
			const own = ownFilterIn(resource, name);
			return own
				? [wheresOf(own, viewerOf(setup, person), Array.isArray(values) ? values : [])]
				: [];
		});
	const deciding = (person: string, filters: Values) =>
		(lens ? [[whereOf(lens, viewerOf(setup, person))]] : chosenIn(person, filters)).filter(
			namesArchive
		);
	return {
		chosenIn,
		deciding,
		whole,
		resource,
		acts: lens && isOwn(lens) ? actingOn(whole, lens) : resource,
		title: lens?.title ?? capital(resource.noun.other),
		wholeHref: addressOf(setup.routes, whole.resourceName),
		listHref: addressOf(setup.routes, lens?.lensId ?? resource.resourceName),
		seenBy: (person: string) =>
			seenBy(resource, personOf(person), closedTo(resource, viewerOf(setup, person))),
		closedTo: (person: string) => closedTo(resource, viewerOf(setup, person)),
		mayHide: (person: string) => mayHide(resource, personOf(person)),
		mayShow: (person: string) => mayShow(resource, personOf(person)),
		calendarFor: (person: string) =>
			mayRead(resource, 'list', holds(person))
				? calendarFor(resource, personOf(person))
				: undefined,
		mayOpen: (person: string, read: 'list' | 'record') =>
			mayRead(resource, read, holds(person)) &&
			(!lens || read === 'record' || mayUse(whole, lens, viewerOf(setup, person))),
		mayImport: (person: string) => !lens && mayImport(whole, holds(person)),
		lists: (person: string) =>
			mayRead(resource, 'record', holds(person))
				? listsFor(resource, personOf(person)).filter(
						({ resource: other }) =>
							panel.resources.includes(other) && mayRead(other, 'list', holds(person))
					)
				: []
	};
};
type Listed = ReturnType<typeof listOf>;
export interface Entry extends Listed {
	readonly lenses: readonly Entry[];
}

export const entryOf = (setup: Setup, resource: AnyResource): Entry => ({
	...listOf(setup, resource),
	lenses: resource.lenses.map((lens) => ({ ...listOf(setup, resource, lens), lenses: [] }))
});

export const lensOf = ({ lenses }: Entry, name: string | undefined) =>
	lenses.find(({ resource }) => resource.lens?.lensId === name);

export const boardOf = (setup: Setup, dashboard: AnyDashboard) => {
	const { panel, holds } = setup;
	const { dashboardName, title, metrics, periods, startsWith } = dashboard;
	const lists = dashboard.lists.flatMap((lens) =>
		panel.resources
			.filter(({ lenses }) => lenses.includes(lens))
			.map((whole) => ({ whole, lens, name: `${dashboardName}.${lens.lensId}` }))
	);
	const metricsFor = (person: string) =>
		metrics.filter((metric) => mayCount(metric, viewerOf(setup, person)));
	const listsFor = (person: string) =>
		lists.filter(
			({ whole, lens }) =>
				mayRead(whole, 'list', holds(person)) && mayUse(whole, lens, viewerOf(setup, person))
		);
	return {
		dashboardName,
		title,
		metrics,
		periods,
		startsWith,
		tag: dashboardTo(dashboard)._tag,
		href: addressOf(setup.routes, dashboardName),
		lists,
		metricsFor,
		listsFor,
		isFor: (person: string) => metricsFor(person).length > 0 || listsFor(person).length > 0
	};
};
export type Board = ReturnType<typeof boardOf>;

export const eachText = (fields: readonly AnyBoundField[]) =>
	fields.flatMap((field) => (field.texts.length > 0 ? field.texts : [field]));

export const lineText = (
	{ kind, title, text }: AnyBoundField,
	value: unknown,
	label?: string | undefined
) => {
	if (value === undefined || value === null || (kind === 'relation' && !label)) return '';
	const shown = text({ value: value as never, label });
	return shown !== '' && kind === 'number' ? `${title} ${shown}` : shown;
};

export const kitOf = (setup: Setup, entry: Entry) => {
	const { panel, fieldTypes, bound, routes, personOf, holds } = setup;
	const { resource, whole, acts } = entry;
	const { resourceName, noun, schema, lens } = resource;
	const { create, update, actions, copies } = acts;
	const copy: AnyAction | false | undefined =
		copies &&
		create &&
		Object.assign(Object.create(create), { actionName: DUPLICATE, title: DUPLICATE });
	const isCopy = (action: string) => Boolean(copy) && action === DUPLICATE;
	const mayCreateAs = (person: string) => mayCreate(acts, personOf(person), holds(person));
	const copyFor = (person: string) =>
		copy && mayCreateAs(person) && entry.mayOpen(person, 'record') ? [copy] : [];
	const opens = lens && isOwn(lens) ? lens.record.by : undefined;
	const fields: Record<string, AnyBoundField> = {};
	const shapes = new Map(
		[create, update, ...actions].flatMap((action): ReadonlyArray<[AnyAction, Shape]> =>
			action ? [[action, shapeFor(panel, acts, action, fieldTypes)]] : []
		)
	);

	const withPicture = opens === undefined ? pictureCells({ whole }) : identity;
	const field = (id: string): AnyBoundField =>
		(fields[id] ??= withPicture(bound.field(resource, id)));

	const lastingAt = (id: string, former: Values) => {
		if (!(id in schema.fields)) return [];
		const { kind, lasting } = field(id);
		const isLost = kind === 'secret' && former[id] !== null;
		return lasting ?? (isLost ? 'Its former value cannot come back.' : []);
	};
	const lastingIn = (ids: readonly string[], former: Values) =>
		[...new Set(ids.flatMap((id) => lastingAt(id, former)))].join(' ');

	const badge = resource.detail
		.filter((id) => id !== resource.title)
		.map(field)
		.find(({ as }) => as === 'badge');

	const hiddenOn =
		(on: AnyResource) =>
		(id: string, person: string, values: Values, withheld: readonly string[] = []): boolean =>
			withheld.includes(id) ||
			hides(on as never, id as never, { person: personOf(person), values } as never);
	const isHidden = hiddenOn(resource);

	const stored = storedIn(schema.fields);
	const isWhole = Schema.is(Schema.toType(Schema.Struct(stored)));
	const hasFieldsOnly = (value: object) => {
		const keys = Object.keys(value);
		return isWhole(value) || (keys.length > 0 && keys.every((key) => key in schema.fields));
	};
	const holdsOwn = (key: string) => {
		const held = schema.fields[key];
		return held !== undefined && Boolean(partsIn(held) ?? linesOf(held) ?? holdsEntries(held));
	};
	const fits = (id: string, value: unknown) =>
		Schema.is(Schema.toType(schema.fields[id] ?? Schema.Never))(value);
	const isOfType = (id: string, value: unknown) =>
		Schema.is(Schema.toType(stored[id] ?? Schema.Never))(value);
	const isRecord = (value: object) =>
		isWhole(value) ||
		('id' in value &&
			hasFieldsOnly(value) &&
			Object.entries(value).every(([id, each]) => isOfType(id, each)));
	const objectsIn = (
		value: unknown,
		isWanted: (value: object) => boolean,
		above: readonly unknown[] = []
	): readonly object[] => {
		if (typeof value !== 'object' || value === null || above.includes(value)) return [];
		const inner = Object.entries(value).flatMap(([key, each]) =>
			holdsOwn(key) ? [] : objectsIn(each, isWanted, [...above, value])
		);
		return isWanted(value) ? [value, ...inner] : inner;
	};

	const veilOf = (person: string, states: readonly State[], refusal?: object) => {
		const last = states.at(-1);
		const told = objectsIn(refusal, isRecord).map((record) => ({
			record: { ...last?.record, ...record },
			withheld: last?.withheld
		}));
		const known = [...states, ...told];
		const words = new Map(
			Object.keys(resource.access)
				.filter((id) =>
					known.some(({ record, withheld }) => isHidden(id, person, valuesOf(record), withheld))
				)
				.map((id) => [id, withArticle(field(id).title.toLowerCase())])
		);
		let lacks = false;
		const over = <Value>(value: Value): Value => {
			if (objectsIn(value, hasFieldsOnly).length === 0) return value;
			if (Array.isArray(value)) return value.map(over) as Value;
			const seen = Object.create(Object.getPrototypeOf(value));
			for (const [key, own] of Object.entries(Object.getOwnPropertyDescriptors(value)))
				Object.defineProperty(seen, key, { ...own, configurable: true });
			for (const [key, inner] of Object.entries(value as object))
				Object.defineProperty(seen, key, {
					value: holdsOwn(key) ? inner : over(inner),
					enumerable: true,
					configurable: true
				});
			if (!hasFieldsOnly(value as object)) return seen;
			for (const [id, word] of words) {
				const isText = fits(id, word);
				Object.defineProperty(seen, id, {
					get: () => {
						if (!isText) lacks = true;
						return isText ? word : undefined;
					}
				});
			}
			return seen;
		};
		return {
			label: (id: string, label: string) => words.get(id) ?? label,
			over,
			told: (write: () => string, otherwise: string) => {
				const lacked = lacks;
				let text = '';
				try {
					text = write();
				} catch (failure) {
					if (!lacks) throw failure;
				}
				const isOtherwise = lacks;
				lacks = lacked;
				if (isOtherwise) return otherwise;
				return [...words.values()].some((word) => text.startsWith(word)) ? capital(text) : text;
			}
		};
	};

	const offers = (among: readonly AnyAction[], available: object): readonly Offer[] => {
		const answers = new Map(Object.entries<Availability>({ ...available }));
		return among.flatMap((action) => {
			const answer = answers.get(action.actionName);
			if (!answer || answer._tag === 'Absent') return [];
			const reason =
				answer._tag === 'Blocked' ? refusalText(action, answer.reason).text : undefined;
			return [{ action, reason }];
		});
	};

	const onRecord = actions.filter(({ on }) => on);
	const alone = actions.filter(({ on }) => !on);
	const onMany = actions.filter(({ many }) => many);
	const onRowFor = (person: string) =>
		[
			...onRecord.filter((action) => !standsLast(action)),
			...(update ? [update] : []),
			...copyFor(person),
			...onRecord.filter(standsLast)
		].filter(({ right }) => holds(person)(right));
	const archivedWhen = marksArchived(resource)
		? { archived: true }
		: actions.find(({ archives }) => archives)?.sets;
	const records = queriesOf<AnyResource>(whole);
	const queries = opens === undefined ? records : queriesOf<AnyResource>(resource);
	const filterable = filterableIn(resource);
	const references = referencesIn(schema).filter((id) => filterable.includes(id));
	const inputs = memoize((action: AnyAction): Readonly<Record<string, AnyBoundField>> => {
		const inputs: readonly AnyBoundField[] = Object.values(bound.inputs(acts, action));
		return Object.fromEntries(eachText(inputs).map((field) => [field.id, field]));
	});

	const measuredIn = (metric: AnyMetric) => {
		const measured = measuredBy(metric);
		return measured === undefined ? undefined : bound.field(metric.of, measured);
	};

	const cardsOn = (place: 'inRowsOf' | 'besideListOf' | 'onRecordsOf') =>
		panel.cards.flatMap((card) => {
			const { [place]: on }: { readonly [Place in typeof place]?: AnyResource } = card;
			return on?.resourceName === resourceName
				? card.metrics.map((metric): NumberCard => ({ ...card, metric }))
				: [];
		});
	const inRows = cardsOn('inRowsOf');
	const trends = inRows.map(({ metric, through = '', as }): RowTrend => {
		const isSecond = as && inRows.some((other) => other.metric === metric && !other.as);
		const more = isSecond ? ', yes or no' : metric.period === undefined ? '' : ', last 7 days';
		return {
			id: `card ${metric.metricName}${as ? ` ${as}` : ''}`,
			title: `${metric.title}${more}`,
			metric,
			through,
			as,
			measured: measuredIn(metric)
		};
	});
	const numbers = { list: cardsOn('besideListOf'), record: cardsOn('onRecordsOf') };

	const isSeenBy =
		(person: string) =>
		({ metric, through }: Pick<NumberCard, 'metric' | 'through'>) =>
			mayCount(metric, viewerOf(setup, person)) &&
			(through === undefined || !mayHide(metric.of, personOf(person))(through));

	const relatedBy = (relation: unknown) =>
		panel.resources.find(({ schema }) => schema === relation);

	const mayName = (held: Schema.Constraint, person: string) => {
		const relation = relationOf(held);
		const target = relation && relatedBy(relation());
		return target
			? mayRead(target, 'record', holds(person)) && !mayHide(target, personOf(person))(target.title)
			: relation === undefined;
	};

	const lineIn = (id: string, value: unknown, label?: string) => {
		const { relation } = field(id);
		const target = relation && relatedBy(relation);
		return target && relationOf(target.schema.fields[target.title] ?? Schema.Never)
			? ''
			: lineText(field(id), value, label);
	};

	const peerOf = (through: string) => {
		const other = opens === undefined ? otherEndOf(resource, through, panel.resources) : undefined;
		return other && { end: other.field, noun: other.noun, isShared: other.isShared };
	};

	const isPlain = (action: AnyAction) => Object.keys(inputs(action)).length === 0 && !action.answer;

	const isSure = ({ right, blockedBy, during }: AnyAction, person: string) =>
		!blockedBy && !during && holds(person)(right);

	const oppositeOf = ({ undoneBy, sets }: AnyAction, { record }: AnyRow, person: string) => {
		const after = Object.entries({ ...Struct.pick(valuesOf(record), ['archived']), ...sets });
		return onRecord.find(
			(back) =>
				back.command === undoneBy &&
				isSure(back, person) &&
				after.every(
					([id, value]) => back.when[id]?.includes(value) ?? !(id === 'archived' && value === true)
				)
		);
	};

	const mayLose = ({ record, withheld }: AnyRow, person: string) => {
		const values = valuesOf(record);
		return Object.keys(useIn(schema).when).some((id) => {
			const isKept = Equal.equals(values[id], unusedValueOf(schema, id));
			return !isKept || isHidden(id, person, values, withheld);
		});
	};

	const undoOf = (action: AnyAction, { row, many }: Aim, person: string) => {
		if (action.undoneBy)
			return row && !many && !mayLose(row, person) ? oppositeOf(action, row, person) : undefined;
		if (!action.archives || !isPlain(action) || !row || many) return undefined;
		const after = { ...row.record, ...action.sets };
		return onRecord.find(
			(back) =>
				back.restores && isSure(back, person) && stateAvailability(back, after)._tag === 'Open'
		);
	};

	const manyFor = (person: string) =>
		entry.mayOpen(person, 'list') ? onMany.filter(({ right }) => holds(person)(right)) : [];

	const isKept = marksArchived(whole) || whole.actions.some(({ archives }) => archives);
	const archivedFor = (person: string, filters: Values): readonly unknown[] => {
		const deciding = entry.deciding(person, filters);
		if (deciding.length === 0) return isKept ? [false] : [false, true];
		const takes = (where: object, side: boolean) => {
			const own = valuesOf(where)['archived'];
			return typeof own === 'boolean' ? own === side : !side || namesArchive([where]);
		};
		return [false, true].filter((side) =>
			deciding.every((wheres) => wheres.some((where) => takes(where, side)))
		);
	};

	const draws = bound.draws(resource);

	return {
		...entry,
		types: fieldTypes,
		narrowedBy: (person: string, filters: Values) => {
			const wheres = lens ? [whereOf(lens, viewerOf(setup, person))] : [];
			return [
				...Object.keys(filters).filter((name) => !ownFilterIn(resource, name)),
				...[...wheres, ...entry.chosenIn(person, filters).flat()].flatMap(fieldsOfWhere)
			];
		},
		noun,
		one: capital(noun.one),
		create,
		update,
		queries,
		showsRecords: opens === undefined,
		countsWithout: () => opens === undefined && leavesOut(resource),
		recordIn: ({ record }: Pick<AnyRow, 'record'>): string | undefined => {
			const id = opens === undefined ? record.id : valuesOf(record)[opens];
			return typeof id === 'string' && id !== '' ? id : undefined;
		},
		afterSaved: <Each extends AnyRow>(row: Each, saved: readonly SavedChange[]) =>
			opens === undefined ? applySaved(resource, row, saved) : row,
		field,
		lastingIn,
		draws,
		filter: (id: string) => bound.filters(resource)[id],
		filterField: (id: string) =>
			draws(id) ? field(id) : (bound.filters(resource)[id] ?? field(id)),
		filterTitle: (name: string) =>
			ownFilterIn(resource, name)?.title ?? (draws(name) ? field(name).title : wordsOf(name)),
		inputs,
		load: (ids: readonly string[]) => bound.load(resource, ids),
		preload: async (action: AnyAction) => {
			const fields = Object.values(inputs(action)).flatMap((field) => [
				field,
				...eachText(field.columns)
			]);
			await Promise.all(fields.map(({ preload }) => preload?.()));
		},
		badge,
		cells: setup.cellsOf(resourceName),
		setup,
		shapeOf: (action: AnyAction) => shapes.get(action) ?? 'dialog',
		actionNamed: (name: string) =>
			[create, update, ...actions].find((action) => action?.actionName === name),
		isHidden,
		fits,
		accessOf: (
			id: string,
			person: string,
			values: Values,
			state: State = { record: values }
		): Access => accessAfter(resource, id, { person: personOf(person), values }, state),
		staysClosed: (id: string, person: string) => staysClosed(resource, personOf(person), id),
		answersAfter: (id: string, person: string, values: Values, typed: readonly string[]) =>
			answersAfter(resource, id, { person: personOf(person), values }, typed),
		titleOf: (
			{ record, withheld, labels }: Pick<AnyRow, 'record' | 'withheld' | 'labels'>,
			person: string
		) => {
			const { title } = resource;
			if (isHidden(title, person, valuesOf(record), withheld)) return record.id;
			const [value, label] = [valuesOf(record)[title], labelsOf({ labels })[title]];
			const named = field(title).text({ value: value as never, label }) || record.id;
			const other = labelsOf({ labels })[peerOf(title)?.end ?? ''];
			return other ? `${named}, ${other}` : named;
		},
		subtitleOf: (
			{ record, withheld, labels }: Pick<AnyRow, 'record' | 'withheld' | 'labels'>,
			person: string,
			beside: readonly string[] = []
		): string => {
			const { subtitle } = resource;
			const values = valuesOf(record);
			return subtitle === undefined ||
				beside.includes(subtitle) ||
				isHidden(subtitle, person, values, withheld)
				? ''
				: lineIn(subtitle, values[subtitle], labelsOf({ labels })[subtitle]);
		},
		lineIn,
		langOf: field(resource.title).langOf,
		veilOf,
		textOf: (action: AnyAction, row: AnyRow | null, person: string) => {
			if (!row) return action.on ? '' : (action.text?.(undefined as never, String as never) ?? '');
			const veil = veilOf(person, [row]);
			const label = (id: string) => veil.label(id, labelsOf(row)[id] ?? '');
			return veil.told(
				() => action.text?.(veil.over(row.record) as never, label as never) ?? '',
				`Some details of this ${noun.one} are hidden from you.`
			);
		},
		badgeOf: <Msg>(h: Html.H<Msg>, { record, withheld }: State, person: string) =>
			badge &&
			!isHidden(badge.id, person, valuesOf(record), withheld) &&
			badge.display(h, { value: valuesOf(record)[badge.id] as never }),
		isArchived: (values: Values) =>
			archivedWhen !== undefined &&
			Object.entries(archivedWhen).every(([field, value]) => values[field] === value),
		mainOffers: (available: object) =>
			offers(
				[
					...onRecord.filter(({ restores }) => restores),
					...onRecord.filter((action) => !standsLast(action))
				],
				available
			),
		otherOffers: (available: object, person?: string) => [
			...offers(update ? [update] : [], available),
			...(person === undefined
				? []
				: copyFor(person).map((action) => ({ action, reason: undefined }))),
			...offers(
				onRecord.filter((action) => standsLast(action) && !action.restores),
				available
			)
		],
		isCopy,
		askedFor: (action: string, row: AnyRow): PageEvents => {
			const { id } = row.record;
			if (isCopy(action)) return PageEvents.OpenedForm({ id: null, copied: id });
			return action === update?.actionName
				? PageEvents.OpenedForm({ id })
				: PageEvents.Asked({ action, row });
		},
		restoreOffer: (available: object) =>
			offers(
				onRecord.filter(({ restores }) => restores),
				available
			)[0],
		aloneOffers: (available: object) => offers(alone, available),
		createOffer: (available: object) => offers(create ? [create] : [], available)[0],
		updateOffer: (available: object) => offers(update ? [update] : [], available)[0],
		follow: (id: string) =>
			Stream.fromEffect(Effect.delay(queries.Follow, '500 millis')).pipe(
				Stream.flatMap(({ record }) => record(id))
			),
		followOthers: (id: string) =>
			Stream.unwrap(Effect.map(queries.Follow, ({ others }) => others(id))),
		mayShare: (person: string) => mayShareViews(whole, holds(person)),
		mayExport: (person: string) => opens === undefined && mayExport(whole, holds(person)),
		trends,
		trendsFor: (person: string) => trends.filter(isSeenBy(person)),
		numbers,
		measuredIn,
		numbersFor: (person: string, place: 'list' | 'record') =>
			numbers[place]
				.filter(isSeenBy(person))
				.filter(
					({ metric }) => opens === undefined && (place === 'record' || takesHere(metric, resource))
				),
		manyFor,
		manyUnder: (person: string, filters: Values) => {
			if (opens !== undefined) return manyFor(person);
			const { archived = archivedFor(person, filters) } = filters;
			const isShown = (value: unknown) => Array.isArray(archived) && archived.includes(value);
			return manyFor(person).filter(({ when }) => when['archived']?.some(isShown) ?? true);
		},
		isPlain,
		undoOf,
		runsAtOnce: (action: AnyAction, { row, many }: Aim, person: string) =>
			(!action.ask && (many ? (many.upTo ?? many.count ?? Infinity) : 1) <= MOST_AT_ONCE) ||
			(action.archives && undoOf(action, { row, many }, person) !== undefined),
		mayChange: (person: string) => update !== undefined && holds(person)(update.right),
		onRowFor,
		moveFor: (person: string) => {
			const move = opens === undefined && !lens?.sort ? whole.ordered?.move : undefined;
			return move && holds(person)(move.right) ? move : undefined;
		},
		mayDo: ({ right }: AnyAction, person: string) => holds(person)(right),
		mayCreate: mayCreateAs,
		aloneFor: (person: string) => alone.filter(({ right }) => holds(person)(right)),
		mayAct: (person: string) => hasRecordLinks(acts) || onRowFor(person).length > 0,
		referencesFor: (person: string) =>
			references.filter((id) => !mayHide(resource, personOf(person))(id)),
		links: linksOf(acts),
		linksOn: ({ record, withheld }: State, person: string) =>
			linksOn(acts, record, (id) => hiddenOn(acts)(id, person, valuesOf(record), withheld)),
		relatedBy,
		peerOf,
		showsDetail: (id: string, person: string) => {
			const target = relatedBy(field(id).relation);
			const subtitle = target?.subtitle;
			return (
				target !== undefined &&
				subtitle !== undefined &&
				mayShow(target, personOf(person))(subtitle) &&
				mayName(target.schema.fields[subtitle] ?? Schema.Never, person)
			);
		},
		recordHref: (id: string) => routes.print(routeTo(whole.resourceName, 'record', { id })),
		hrefOf: (relation: unknown, id: unknown, person: string) => {
			const target = relatedBy(relation);
			return target &&
				typeof id === 'string' &&
				id !== '' &&
				mayRead(target, 'record', holds(person))
				? routes.print(routeTo(target.resourceName, 'record', { id }))
				: undefined;
		}
	};
};
export type Kit = ReturnType<typeof kitOf>;

export const importTitle = ({ noun }: Pick<Kit, 'noun'>) => `Import ${noun.other}`;

export const alwaysIn = ({ resource: { title } }: Kit, start: readonly string[]) =>
	start.includes(title) ? title : start[0];

export const withTrends = (fields: readonly string[], trends: readonly RowTrend[]) =>
	fields.toSpliced(1, 0, ...trends.map(({ id }) => id));

export const isOther = (kit: Kit, person: string, start: readonly string[]) => (id: string) =>
	!start.includes(id) && kit.mayShow(person)(id) && kit.draws(id);

export const surfaceTitle = ({ title, answer }: AnyAction, { noun }: Kit, name: string) => {
	if (name === '') return title;
	const ending = ` ${noun.one}`;
	const bare = title.toLowerCase().endsWith(ending) ? title.slice(0, -ending.length) : title;
	return answer ? `${bare} of ${name}` : `${bare} ${name}`;
};

export const doneWith = ({ done, sets, removes, archives, restores }: AnyAction) => {
	const [state] = Object.values(sets).filter((value) => typeof value === 'string');
	if (done !== undefined) return done;
	if (removes) return 'removed';
	if (archives) return 'archived';
	if (restores) return 'restored';
	return state === undefined ? 'updated' : wordsOf(state).toLowerCase();
};
