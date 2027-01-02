import * as Effect from 'effect/Effect';
import { Component, Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { NEW, newRow } from '#repo/components/internal';
import {
	conditionOf,
	equalsIn,
	labelOfList,
	mayCreate,
	namesIn,
	offersIn,
	pathOf,
	RECORD_OF_PART,
	withArticle,
	type AnyAction
} from '#repo/core/internal';
import { entriesIn, emptiedBy, idsIn, type AnyBoundField, type Offer } from '#repo/fields/internal';
import type { Pages } from './desk.ts';
import type { Drafts } from './entries.ts';
import type { Kit, Values } from './kit.ts';
import { labelWith, nameIn, rowsIn } from './part-drafts.ts';
import type { InputNeeds } from './record-form.ts';
import type { News } from './saved.ts';

const MOST_LAYERS = 3;

const Late = Mount.make('Late', {}, () => Effect.sleep('300 millis'));
const Lost = Mount.make('Lost', {}, () => Effect.void);

export const waiting = <Msg>(h: Html.H<Msg>, hasFailed: boolean, told: (outcome: Outcome) => Msg) =>
	h.span
		.key(`${hasFailed}`)
		.attr('hidden', '')
		.onMount(
			hasFailed
				? Lost().pipe(Mount.map(() => told({ waits: 'lost', left: true })))
				: Late().pipe(Mount.map(() => told({ waits: 'late' })))
		);

interface Typed {
	readonly input: string;
	readonly draft: string;
	readonly label: string;
}

interface Place {
	readonly key: string;
	readonly input: string;
	readonly part?: string;
	readonly field: AnyBoundField;
	readonly fields: Readonly<Record<string, AnyBoundField>>;
	readonly text: string;
	readonly nameOf: (field: string) => string;
	readonly asks: {
		readonly resource: string;
		readonly form: string;
		readonly field: string;
		readonly follows: ReturnType<AnyBoundField['followed']>['follows'];
	};
}

type Given = Readonly<Record<string, Chosen>>;

export interface Layer extends Place {
	readonly given: Given;
	readonly pages: Pages;
	readonly draft: string;
}

export interface Chosen {
	readonly id: string;
	readonly label: string;
}

export interface Outcome {
	readonly made?: string;
	readonly isHidden?: boolean;
	readonly closed?: boolean;
	readonly left?: boolean;
	readonly waits?: 'late' | 'lost';
}

interface Note {
	readonly held: string;
	readonly text: string;
	readonly waits?: boolean;
}

interface State {
	readonly turn: number;
	readonly layer: Layer | null;
	readonly closed: boolean;
	readonly notes: Readonly<Record<string, Note>>;
}

const lasting = (notes: State['notes']) =>
	Object.fromEntries(Object.entries(notes).filter(([, { waits }]) => !waits));

interface Filled {
	readonly drafts: Drafts;
	readonly labels: Drafts;
}

export interface Adding {
	readonly covers: boolean;
	readonly asks: (field: AnyBoundField | undefined, draft: string) => boolean;
	readonly at: (
		key: string,
		field: AnyBoundField,
		draft: string | undefined
	) => { readonly offer: Offer | undefined; readonly help?: string };
	readonly asked: (
		form: string,
		model: Filled & {
			readonly seen: { readonly action: string | null };
			readonly record: Values;
			readonly submits: boolean;
			readonly stopped: boolean;
		},
		typed: Typed
	) => { readonly adding: Adding; readonly submits: false; readonly stopped: boolean } | undefined;
	readonly drawn: <Msg>(
		h: Html.H<Msg>,
		filled: Filled,
		typedFrom: (input: string) => (draft: string, label: string) => Msg,
		tell: (news: News) => Msg
	) => View.Content<Msg, InputNeeds> | null;
}

type PlaceForm = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key: string;
		readonly props: { readonly layer: Layer; readonly depth: number; readonly person: string };
		readonly onEmit: {
			readonly Chose: (chosen: {
				readonly choice: Chosen;
				readonly closed: boolean;
			}) => Msg | undefined;
			readonly Ended: (ended: { readonly outcome: Outcome }) => Msg;
			readonly Told: (told: { readonly news: News }) => Msg;
		};
		readonly fallback: (state: { readonly _tag: string }) => View.Content<Msg>;
	}
) => View.Content<Msg, InputNeeds>;

const NewForm = Component.lazy('NewForm', () =>
	import('./new-form.ts').then(({ NewForm }) => NewForm)
) as unknown as PlaceForm;

const chosenIn = (
	{ kind }: AnyBoundField,
	draft: string,
	label: string,
	{ id, ...one }: Chosen
) => {
	if (kind !== 'relations') return { draft: id, label: one.label };
	const held = entriesIn({ value: idsIn(draft), label }).filter((each) => each.id !== id);
	const all = [...held, { id, name: one.label }];
	return {
		draft: JSON.stringify(all.map((each) => each.id).sort()),
		label: labelOfList(all.map((each) => [each.id, each.name]))
	};
};

const heldAt = ({ input, part, field }: Place, { drafts }: Filled) => {
	const draft = drafts[input] ?? '';
	return part === undefined
		? draft
		: (rowsIn(draft).find(({ id }) => id === part)?.drafts[field.id] ?? '');
};

const withChoice = (place: Place, filled: Filled, choice: Chosen): Typed => {
	const { input, part, field, fields } = place;
	const held = heldAt(place, filled);
	const label = filled.labels[input] ?? '';
	if (part === undefined) return { input, ...chosenIn(field, held, label, choice) };
	const next = chosenIn(field, held, nameIn(label, field.id, held) ?? '', choice);
	const emptied = emptiedBy(fields, field.id);
	const rows = rowsIn(filled.drafts[input] ?? '').map((row) =>
		row.id === part
			? { ...row, drafts: { ...row.drafts, ...emptied, [field.id]: next.draft } }
			: row
	);
	return {
		input,
		draft: JSON.stringify(rows),
		label: labelWith(label, field.id, [[next.draft, next.label]])
	};
};

export const addingOf = (
	kit: Kit,
	{
		person,
		nested
	}: { readonly person: string; readonly nested?: { readonly depth: number } | undefined }
): Adding => {
	const { resourceName } = kit.resource;
	const depth = nested?.depth ?? 0;
	const targetOf = ({ relation }: AnyBoundField) =>
		kit.setup.panel.resources.find(({ schema }) => schema === relation);
	const asks: Adding['asks'] = (field, draft) =>
		field?.creates === true && idsIn(draft).includes(NEW);
	const offerFor = (field: AnyBoundField): Offer | undefined => {
		const target = targetOf(field);
		if (!field.creates || !target?.create?.saves || depth >= MOST_LAYERS - 1) return undefined;
		const { noun } = target;
		const { personOf, holds } = kit.setup;
		return mayCreate(target, personOf(person), holds(person))
			? { row: (term, isSettled) => newRow(`New ${noun.one}`, term, isSettled) }
			: { empty: `No matches. You can choose ${withArticle(noun.one)}, but not create one.` };
	};

	const placeOf = (
		action: AnyAction,
		form: string,
		{ input, draft, label }: Typed,
		{ drafts, labels }: Filled,
		record: Values | undefined
	): Place | undefined => {
		const fields = kit.inputs(action);
		const owner = fields[input];
		const placeAt = (
			field: AnyBoundField,
			path: string,
			name: string,
			among: Drafts,
			stored: Values | undefined,
			nameOf: Place['nameOf']
		): Omit<Place, 'key' | 'fields'> => ({
			input,
			field,
			text: field.kind === 'relations' ? (namesIn(name).get(NEW) ?? '') : name,
			nameOf,
			asks: {
				resource: resourceName,
				form,
				field: path,
				follows: field.followed(among, stored).follows
			}
		});
		if (owner && asks(owner, draft))
			return {
				...placeAt(owner, input, label, drafts, record, (id) => labels[id] ?? ''),
				key: input,
				fields
			};
		for (const row of owner?.parts ? rowsIn(draft) : [])
			for (const column of owner?.columns ?? []) {
				const { id: part, drafts } = row;
				const held = drafts[column.id] ?? '';
				if (asks(column, held))
					return {
						...placeAt(
							column,
							pathOf(input, column.id),
							nameIn(label, column.id, held) ?? '',
							drafts,
							{ id: part, [RECORD_OF_PART]: record?.['id'] },
							(id) => nameIn(label, id, drafts[id] ?? '') ?? ''
						),
						key: `${input} ${part} ${column.id}`,
						part,
						fields: Object.fromEntries((owner?.columns ?? []).map((each) => [each.id, each]))
					};
			}
		return undefined;
	};

	const givenFor = ({ asks: { field, follows }, nameOf }: Place, { kit: made }: Pages): Given => {
		const offer = offersIn(kit.resource.schema)[field];
		const inputs = made.create ? made.inputs(made.create) : {};
		const where = offer && follows ? conditionOf(offer, follows) : undefined;
		return Object.fromEntries(
			Object.entries(equalsIn(where ?? {})).flatMap(([id, value]) => {
				const input = id === 'id' ? undefined : inputs[id];
				const from = Object.entries(follows ?? {}).find((each) => each[1] === value)?.[0];
				const label = input?.relation && from !== undefined ? nameOf(from) : '';
				return input ? [[id, { id: input.draft(value as never), label }]] : [];
			})
		);
	};

	const withState = (state: State): Adding => ({
		covers: state.layer !== null && !state.closed,
		asks,
		at: (key, field, draft = '') => {
			const { held = '', text = '' } = state.notes[key] ?? {};
			const isNoted = text !== '' && (draft === held || draft.includes(JSON.stringify(held)));
			return { offer: offerFor(field), ...(isNoted && { help: text }) };
		},
		asked: (form, model, typed) => {
			const action = kit.actionNamed(model.seen.action ?? '');
			const { drafts, labels, record } = model;
			const place = action && placeOf(action, form, typed, { drafts, labels }, record);
			const pages = place && kit.setup.pagesOf(targetOf(place.field)?.resourceName ?? '');
			if (!pages) return undefined;
			const draft = heldAt(place, { drafts, labels: {} });
			const notes = lasting(state.notes);
			return {
				adding: withState({
					turn: state.turn + 1,
					layer: { ...place, pages, draft, given: givenFor(place, pages) },
					closed: false,
					notes
				}),
				submits: false,
				stopped: model.submits || model.stopped
			};
		},
		drawn: (h, filled, typedFrom, tell) => {
			const { layer, turn, notes } = state;
			if (!layer) return null;
			const { key, pages, draft, asks: asked } = layer;
			const [action] = asked.form.split(' ');
			const isWhole = [kit.create, kit.update].some((each) => each?.actionName === action);
			const { one } = pages.kit.noun;
			const noteOn = ({ made, isHidden, waits }: Outcome): Note | undefined => {
				if (waits)
					return {
						held: draft,
						text:
							waits === 'late'
								? 'Loading the form...'
								: `The form did not arrive. Choose “New ${one}” again.`,
						waits: true
					};
				if (isHidden)
					return {
						held: draft,
						text: `The ${one} exists, and you cannot choose it here.`
					};
				return made === undefined
					? undefined
					: {
							held: made,
							text: `Created. It stays, even if you cancel this ${isWhole ? kit.noun.one : 'form'}.`
						};
			};
			const ended = (outcome: Outcome) => {
				const note = noteOn(outcome);
				return tell({
					adding: withState({
						turn,
						layer: outcome.left ? null : layer,
						closed: state.closed || outcome.closed === true,
						notes: { ...lasting(notes), ...(note && { [key]: note }) }
					})
				});
			};
			return NewForm(h, {
				key: `new ${turn}`,
				props: { layer, depth: depth + 1, person },
				onEmit: {
					Chose: ({ choice, closed }) => {
						const isFree = layer.field.kind === 'relations' || heldAt(layer, filled) === draft;
						if (closed && !isFree) return undefined;
						const next = withChoice(layer, filled, choice);
						return typedFrom(next.input)(next.draft, next.label);
					},
					Ended: ({ outcome }) => ended(outcome),
					Told: ({ news }) => tell(news)
				},
				fallback: ({ _tag }) => waiting(h, _tag === 'Failure', ended)
			});
		}
	});
	return withState({ turn: 0, layer: null, closed: false, notes: {} });
};
