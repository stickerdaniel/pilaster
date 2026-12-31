import * as Equal from 'effect/Equal';
import * as Record from 'effect/Record';
import * as Struct from 'effect/Struct';
import type { Html } from 'effect/ui/html';
import {
	conditionTextOf,
	copiedFrom,
	decodedIn,
	isEmptyAt,
	isUnusedValue,
	leadingTo,
	lossTextOf,
	neededIn,
	passedIn,
	requiredIn,
	unusedIn,
	unusedValueOf,
	unusedWordsOf,
	useIn,
	useProblemsIn,
	withUnfilled,
	type AnyAction,
	type CopyOf,
	type RecordSchema,
	type Section,
	type Unfit
} from '#repo/core/internal';
import { followersOf, type Choices } from '#repo/fields/internal';
import {
	changedIn,
	draftsOf,
	ownerOf,
	sentIn,
	storedIn,
	valueIn,
	type Drafts,
	type Entry,
	type Found,
	type Problem
} from './entries.ts';
import { eachText, valuesOf, type AnyRow, type Kit, type State, type Values } from './kit.ts';

const and = new Intl.ListFormat('en');

export const joined = (titles: readonly string[]) => and.format(titles);

type Known = readonly [record: object, state: State | undefined];

export type Brought = Readonly<Record<string, Values>>;

const copiesIn = (schema: RecordSchema) =>
	Object.keys(useIn(schema).derives).map((copy) => {
		const [reference = ''] = copiedFrom(schema, copy) ?? [];
		return { copy, reference };
	});

const isBlank = (value: unknown) => value === undefined || value === null || value === '';

const copyOver =
	(schema: RecordSchema, held: Values | undefined, brought: Brought): CopyOf =>
	(copy, finished) => {
		const [reference = ''] = copiedFrom(schema, copy) ?? [];
		const id = finished[reference];
		if (held && Equal.equals(id, held[reference])) return held[copy];
		if (isBlank(id)) return unusedValueOf(schema, copy) ?? null;
		return typeof id === 'string' ? brought[reference]?.[copy] : undefined;
	};

interface Asks {
	readonly person: string;
	readonly held: Values | undefined;
	readonly state: State | undefined;
	readonly known: readonly Known[];
	readonly inputs: readonly string[];
	readonly sets: object;
	readonly shown: readonly string[];
	readonly brought: Brought;
}

export interface Used {
	readonly values: Values;
	readonly unused: ReadonlySet<string>;
	readonly out: readonly string[];
	readonly emptied: readonly string[];
	readonly barred: readonly string[];
	readonly needed: readonly string[];
	readonly asked: readonly string[];
	readonly statesOf: (field: string, next: Values) => readonly Known[] | undefined;
	readonly leadOf: (path: string) => string;
	readonly misusedBy: (
		typedOver: readonly string[],
		isKnown: (field: string) => boolean
	) => readonly Unfit[];
}

export const drawnIn = <Row extends { readonly id: string }>(
	schema: RecordSchema,
	values: Values,
	visible: readonly Row[]
) => {
	const unused = unusedIn(schema, values);
	return {
		items: visible.filter(({ id }) => !unused.has(id) || !isEmptyAt(schema, id, values[id])),
		says: ({ fields, otherwise }: Section) =>
			otherwise !== '' &&
			visible.some(({ id }) => fields.includes(id)) &&
			visible.every(({ id }) => !fields.includes(id) || unused.has(id))
	};
};

export type Judged = Pick<Used, 'values'> & Partial<Used>;

export const usedIn = (
	kit: Kit,
	typed: Values,
	{ person, held, state, known, inputs, sets, shown, brought }: Asks
): Used => {
	const { schema } = kit.resource;
	const ruled = Object.keys(useIn(schema).when);
	const copies = Object.keys(useIn(schema).derives);
	const given: Values = { ...withUnfilled(schema, typed, inputs), ...sets };
	const { finished } = passedIn(schema, given, held ?? null, copyOver(schema, held, brought));
	const chosen: Values = { ...given, ...Struct.pick(finished, copies) };
	const unused = unusedIn(schema, chosen);
	const before = held && unusedIn(schema, held);
	const out = ruled.filter((field) => unused.has(field) && !shown.includes(field));
	const asked: Values = {
		...chosen,
		...Object.fromEntries(
			out.map((field) => [field, held ? held[field] : unusedValueOf(schema, field)])
		)
	};
	const followed = passedIn(schema, asked, held ?? null).finished;
	const read = ruled.filter((field) => asked[field] !== undefined);
	const lacks = (field: string) =>
		before !== undefined && !before.has(field) && isEmptyAt(schema, field, held?.[field]);
	const emptied = read.filter(
		(field) =>
			held !== undefined &&
			Equal.equals(asked[field], held[field]) &&
			!Equal.equals(followed[field], held[field]) &&
			!kit.isHidden(field, person, held, state?.withheld)
	);
	const isClosed = (field: string) =>
		known.some(([values, each]) => kit.accessOf(field, person, valuesOf(values), each) !== 'open');
	return {
		unused,
		values: { ...typed, ...Struct.pick(followed, [...read, ...copies]) },
		out,
		emptied,
		barred: emptied.filter(isClosed),
		needed: neededIn(schema, chosen).filter((field) => !lacks(field)),
		asked: held ? [] : requiredIn(schema, chosen),
		leadOf: (path) => copiedFrom(schema, path)?.[0] ?? path,
		misusedBy: (typedOver, isKnown) =>
			useProblemsIn(
				schema,
				asked,
				held ?? null,
				held ? typedOver : inputs.filter((field) => !out.includes(field))
			).filter(({ reads }) => reads.every(isKnown)),
		statesOf: (field, next) => {
			if (!state || !before || !ruled.includes(field)) return undefined;
			if (unused.has(field))
				return !before.has(field) && isUnusedValue(schema, field, asked[field]) ? known : undefined;
			if (!before.has(field)) return undefined;
			const { record, withheld } = state;
			const [was, is] = [record, next].map((each) =>
				kit.accessOf(field, person, valuesOf(each), { record, withheld })
			);
			return [[next, was === is ? state : { record, withheld }]];
		}
	};
};

const isCopied = (schema: RecordSchema, entries: readonly Entry[], copy: string) =>
	entries.some(
		({ asked, field: { id, kind } }) =>
			asked && kind === 'relation' && id === copiedFrom(schema, copy)?.[0]
	);

export const withCopies = (kit: Kit, entries: readonly Entry[]): readonly Entry[] => {
	const { schema } = kit.resource;
	const order = Object.keys(schema.fields);
	return Object.keys(useIn(schema).derives).reduce<readonly Entry[]>((all, copy) => {
		if (!isCopied(schema, all, copy) || all.some((entry) => ownerOf(entry) === copy)) return all;
		const drawn = eachText([kit.field(copy)]).map((field) => ({
			field,
			asked: false,
			optional: false,
			mayBeLeftOut: true,
			group: undefined
		}));
		const at = all.findIndex((entry) => order.indexOf(ownerOf(entry)) > order.indexOf(copy));
		const place = at === -1 ? all.length : at;
		return [...all.slice(0, place), ...drawn, ...all.slice(place)];
	}, entries);
};

export const draftsFor = (
	{ asked }: Entry,
	drafts: Drafts,
	{ used }: Pick<Drawn, 'used'>
): Drafts =>
	asked && used ? { ...Struct.omit(drafts, Object.keys(used.copies)), ...used.waits } : drafts;

export interface Carried {
	readonly brought: Brought;
	readonly awaited: readonly string[];
}

interface Carrying {
	readonly drafts: Drafts;
	readonly base: { readonly drafts: Drafts };
	readonly newest: AnyRow | null;
	readonly suggested: readonly string[];
	readonly carried: Carried;
}

const pathsOf = (action: AnyAction | undefined) =>
	Object.entries(action?.suggests ?? {}).flatMap(([field, path]) =>
		typeof path === 'string' ? [{ field, reference: path.split('.')[0] ?? '' }] : []
	);

const hasMoved = ({ drafts, base, newest }: Carrying, id: string) =>
	!isBlank(drafts[id]) && (newest === null || drafts[id] !== base.drafts[id]);

const wantedIn = (schema: RecordSchema, { drafts, newest, suggested }: Carrying) => {
	const unused = newest && unusedIn(schema, valuesOf(newest.record));
	return (entry: Entry) => {
		const { id } = entry.field;
		return suggested.includes(id) || (drafts[id] === '' && !!unused?.has(ownerOf(entry)));
	};
};

export const carriedAmong = (
	{ resource: { schema } }: Kit,
	action: AnyAction | undefined,
	open: readonly Entry[],
	model: Carrying
) => {
	const { drafts } = model;
	const paths = pathsOf(action);
	const sources = [...copiesIn(schema), ...paths].map(({ reference }) => reference);
	const owners = open.filter(wantedIn(schema, model)).map(ownerOf);
	const wanted = paths.filter(({ field }) => owners.includes(field));
	return open.flatMap(({ field: { id, kind } }) =>
		kind === 'relation' &&
		!isBlank(drafts[id]) &&
		(hasMoved(model, id) ? sources.includes(id) : wanted.some(({ reference }) => reference === id))
			? [id]
			: []
	);
};

export const broughtTo = (
	kit: Kit,
	action: AnyAction | undefined,
	model: Carrying,
	openOf: () => readonly Entry[],
	answerTo: (reference: string, chosen: string) => Choices | undefined
): Carried => {
	const { resource } = kit;
	const { schema } = resource;
	const { drafts, newest, carried } = model;
	const copies = copiesIn(schema);
	const references = [
		...new Set([...copies, ...pathsOf(action)].map(({ reference }) => reference))
	];
	const asked = references.length === 0 ? [] : carriedAmong(kit, action, openOf(), model);
	const sources = references.map((reference) => {
		const id = drafts[reference] ?? '';
		const own = copies.filter((copy) => copy.reference === reference);
		const former: Values = Object.fromEntries(
			own.map(({ copy }) => [copy, id && newest ? valuesOf(newest.record)[copy] : null])
		);
		const hasOwn = hasMoved(model, reference);
		const before = { ...carried.brought[reference], ...(hasOwn ? {} : former) };
		const from = isBlank(id) ? '' : carried.brought[reference]?.['id'];
		if (!asked.includes(reference))
			return { reference, values: { ...(hasOwn ? {} : before), id: from }, awaits: false };
		const answer = answerTo(reference, id);
		if (!answer) return { reference, values: { ...former, ...before, id: from }, awaits: true };
		const { brings = {} } = answer.entries.find((each) => each.id === id) ?? {};
		const values = Record.map(brings, (value, field) => decodedIn(resource, field, value));
		return {
			reference,
			values: { ...values, ...(hasOwn ? {} : former), id },
			awaits: false
		};
	});
	return {
		brought: Object.fromEntries(sources.map(({ reference, values }) => [reference, values])),
		awaited: sources.flatMap(({ reference, awaits }) => (awaits ? [reference] : []))
	};
};

export const filledIn = (
	{ resource: { schema } }: Kit,
	action: AnyAction,
	openBefore: readonly Entry[],
	open: readonly Entry[],
	free: readonly Entry[],
	before: Carried,
	model: Carrying
) => {
	const were = openBefore.map(({ field: { id } }) => id);
	const came = open.flatMap(({ field: { id } }) => (were.includes(id) ? [] : [id]));
	const isWanted = wantedIn(schema, model);
	const paths = new Map(pathsOf(action).map(({ field, reference }) => [field, reference]));
	const filled: Drafts = Object.fromEntries(
		free.flatMap((entry) => {
			const { field } = entry;
			const owner = ownerOf(entry);
			const reference = paths.get(owner) ?? '';
			const { id, [owner]: brings } = model.carried.brought[reference] ?? {};
			const isNew = id !== before.brought[reference]?.['id'] || came.includes(field.id);
			if (!id || !isNew || id !== model.drafts[reference]) return [];
			if (!hasMoved(model, reference) && !isWanted(entry)) return [];
			const value = valueIn({ [owner]: brings }, field);
			return [[field.id, value === undefined ? '' : field.draft(value as never)]];
		})
	);
	return [came, filled] as const;
};

export const usedAmong = (
	kit: Kit,
	all: readonly Entry[],
	{ out = [], needed = [], asked = [], values }: Found,
	record: object | null,
	awaited: readonly string[]
) => {
	const { schema } = kit.resource;
	const restOf = (entry: Entry) => {
		const owner = ownerOf(entry);
		return storedIn(entry, undefined, { [owner]: unusedValueOf(schema, owner) });
	};
	const isAbsent = (entry: Entry) =>
		out.includes(ownerOf(entry)) && (entry.mayBeLeftOut || restOf(entry) !== undefined);
	const absent = all.filter(isAbsent);
	const copied = all.filter((entry) => !entry.asked && isCopied(schema, all, ownerOf(entry)));
	const waits = copiesIn(schema).flatMap(({ copy, reference }) =>
		isBlank(values[reference]) || awaited.includes(reference) ? [copy] : []
	);
	const isEmpty = (entry: Entry) => copied.includes(entry) && isBlank(values[ownerOf(entry)]);
	const isNeeded = ({ field: { id }, lines }: Entry) => !lines && needed.includes(id);
	const inUse = (entry: Entry): Entry => {
		const { id } = entry.field;
		const isAsked = entry.asked && asked.includes(ownerOf(entry));
		const own = isAsked
			? { ...entry, optional: kit.field(id).optional, mayBeLeftOut: false, group: undefined }
			: entry;
		return isNeeded(entry) ? { ...own, optional: false } : own;
	};
	return {
		absent,
		entries: all.filter((entry) => !absent.includes(entry) && !isEmpty(entry)).map(inUse),
		copies: Object.fromEntries(
			copiesIn(schema).map(({ copy }) => [copy, waits.includes(copy) ? undefined : values[copy]])
		) as Values,
		waits: Object.fromEntries(waits.map((copy) => [copy, ''])),
		copied: draftsOf(copied, { record: values }),
		blanks: Object.fromEntries(
			sentIn(absent, [], record).flatMap((entry) =>
				entry.asked && !entry.mayBeLeftOut ? [[entry.field.id, restOf(entry)]] : []
			)
		) as Values
	};
};

export const causeOf = (schema: RecordSchema, field: string, changed: readonly string[]) =>
	leadingTo(schema, field, changed)[0];

export const isLedBy = (schema: RecordSchema, field: string, deciding: string) =>
	causeOf(schema, field, [deciding]) !== undefined;

export const onlyWhile = (schema: RecordSchema, field: string) =>
	`Only used while ${conditionTextOf(schema, field)}.`;

const titlesOf = (kit: Kit, fields: readonly string[]) =>
	fields.map((field) => kit.field(field).title);

const endsOf = (kit: Kit, fields: readonly string[]) => {
	const words = fields.map((field) => unusedWordsOf(kit.resource.schema, field));
	const titles = titlesOf(kit, fields);
	return {
		emptied: titles.filter((_, at) => words[at] === undefined),
		set: titles.flatMap((title, at) => {
			const to = words[at];
			return to === undefined ? [] : [{ title, to }];
		})
	};
};

export const followedText = (kit: Kit, fields: readonly string[]) => {
	const { emptied, set } = endsOf(kit, fields);
	return [
		...(emptied.length > 0
			? [`${joined(emptied)} ${emptied.length === 1 ? 'is' : 'are'} empty now.`]
			: []),
		...set.map(({ title, to }) => `${title} is set to ${to} now.`)
	].join(' ');
};

export const willFollow = (kit: Kit, what: string, fields: readonly string[]) => {
	const { emptied, set } = endsOf(kit, fields);
	const changes = [
		...(emptied.length > 0 ? [`empty ${joined(emptied)}`] : []),
		...set.map(({ title, to }) => `set ${title} to ${to}`)
	];
	return changes.length === 0 ? '' : `${what} will ${joined(changes)}.`;
};

export const willBecome = (kit: Kit, fields: readonly string[]): readonly string[] => {
	const { emptied, set } = endsOf(kit, fields);
	return [
		...(emptied.length > 0 ? [`${joined(emptied)} will become empty.`] : []),
		...set.map(({ title, to }) => `${title} will become ${to}.`)
	];
};

export const Appeared = <Msg>(h: Html.H<Msg>, kit: Kit, fields: readonly string[]) =>
	h.p
		.key('appeared')
		.class('sr-only')
		.attr('role', 'status')
		.children(fields.length > 0 && `${joined(titlesOf(kit, fields))} can be filled in now.`);

export const NoneInUse = <Msg>(h: Html.H<Msg>, text: string, used: boolean) =>
	h.p
		.class('text-xs text-pretty text-muted-foreground xl:text-sm')
		.attr('role', 'status')
		.children(!used && text);

export const emptiedBy = (absent: readonly Entry[]) => {
	const owners = absent.map(ownerOf);
	return ({ otherwise, fields }: Section) =>
		otherwise !== '' && fields.some((field) => owners.includes(field));
};

export const shownWith = (
	shown: readonly string[],
	absent: readonly Entry[],
	among: readonly string[]
) => [
	...new Set([...shown, ...absent.filter(({ field: { id } }) => among.includes(id)).map(ownerOf)])
];

type Losing = Pick<Found, 'emptied' | 'barred' | 'typedOver'>;

interface Viewed {
	readonly action: AnyAction | undefined;
	readonly absent: readonly Entry[];
	readonly before: Readonly<Record<string, string | undefined>>;
	readonly changed: readonly string[];
	readonly found: Losing;
}

const emptiesAt = (
	kit: Kit,
	{ emptied = [], barred = [], typedOver }: Losing,
	input: string,
	what: string
) =>
	willFollow(
		kit,
		what,
		emptied.filter(
			(field) => !barred.includes(field) && causeOf(kit.resource.schema, field, typedOver) === input
		)
	);

export const helpWith = (
	kit: Kit,
	{ action, changed, found }: Viewed,
	input: string,
	help: string | undefined
) => {
	const [reference] = copiedFrom(kit.resource.schema, input) ?? [];
	if (reference !== undefined) return `Follows from ${kit.field(reference).title}.`;
	const isEdit = action === kit.update && changed.includes(input);
	const empties = emptiesAt(kit, found, input, isEdit ? 'Saving' : 'This');
	if (empties === '') return help;
	return isEdit && help ? `${help.replace(/\.$/, '')}. ${empties}` : empties;
};

export const lossesIn = (
	kit: Kit,
	action: AnyAction | undefined,
	{ barred = [], typedOver }: Losing
): readonly Problem[] =>
	(action === kit.update ? barred : []).map((field) => ({
		inputs: [causeOf(kit.resource.schema, field, typedOver) ?? ''],
		message: lossTextOf(kit.resource.schema, field)
	}));

interface Drawn {
	readonly action: AnyAction | undefined;
	readonly entries: readonly Entry[];
	readonly open: readonly Entry[];
	readonly used: { readonly copies: Values; readonly waits: Drafts } | undefined;
}

export const turnedIn = <P extends Problem>(
	kit: Kit,
	before: Drawn,
	{ action, entries, open, used }: Drawn,
	appeared: readonly string[],
	{ problems, waiting }: { readonly problems: readonly P[]; readonly waiting: readonly string[] }
) => {
	const [were, now] = [before.open, open].map((among) => among.map(ownerOf)) as [
		string[],
		string[]
	];
	const came = Object.keys(useIn(kit.resource.schema).when).filter(
		(field) => now.includes(field) && !were.includes(field)
	);
	const drawn = entries.map(({ field: { id } }) => id);
	const followers = Object.keys(used?.copies ?? {})
		.filter((copy) => !Equal.equals(used?.copies[copy], before.used?.copies[copy]))
		.flatMap((copy) => (action ? followersOf(kit.inputs(action), copy) : []));
	return {
		waiting: [...new Set([...waiting, ...followers])],
		appeared: came.length > 0 ? came : appeared.filter((field) => now.includes(field)),
		problems: problems.filter(
			({ inputs }) => inputs.length === 0 || inputs.some((id) => drawn.includes(id))
		)
	};
};

export const refusedIn = <P extends Problem>(
	kit: Kit,
	{ absent, before, found: { typedOver } }: Viewed,
	drafts: Drafts,
	problems: readonly P[]
) => {
	const leftIn = absent.filter(({ field: { id } }) =>
		problems.some(({ inputs, by }) => by !== undefined && inputs.includes(id))
	);
	const causeAt = (inputs: readonly string[]) => {
		const field = leftIn.find(({ field: { id } }) => inputs.includes(id));
		return field && causeOf(kit.resource.schema, ownerOf(field), typedOver);
	};
	const causes = new Set(problems.flatMap(({ inputs }) => causeAt(inputs) ?? []));
	return {
		atInputs: problems.filter(({ inputs }) => causeAt(inputs) === undefined),
		waiting: changedIn(
			absent.filter((entry) => !leftIn.includes(entry)),
			drafts,
			before
		),
		atCauses: (next: Losing): readonly Problem[] =>
			[...causes].map((cause) => ({
				inputs: [cause],
				message: [
					...problems
						.filter(({ inputs }) => causeAt(inputs) === cause)
						.map(({ inputs: [id = ''], by = '', message }) =>
							namedIn(message, by, kit.field(id).title)
						),
					emptiesAt(kit, next, cause, 'Saving')
				]
					.join(' ')
					.trim()
			}))
	};
};

export const namedIn = (message: string, by: string, title: string) =>
	['changed', 'emptied'].reduce(
		(text, what) => text.replace(`${by} ${what} it`, `${by} ${what} ${title}`),
		message
	);
