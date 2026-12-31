import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import type { Html } from 'effect/ui/html';
import {
	conditionTextOf,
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
	type RecordSchema,
	type Section,
	type Unfit
} from '#repo/core/internal';
import {
	changedIn,
	ownerOf,
	sentIn,
	storedIn,
	type Drafts,
	type Entry,
	type Found,
	type Problem
} from './entries.ts';
import { valuesOf, type Kit, type State, type Values } from './kit.ts';

const and = new Intl.ListFormat('en');

export const joined = (titles: readonly string[]) => and.format(titles);

type Known = readonly [record: object, state: State | undefined];

interface Asks {
	readonly person: string;
	readonly held: Values | undefined;
	readonly state: State | undefined;
	readonly known: readonly Known[];
	readonly inputs: readonly string[];
	readonly sets: object;
	readonly shown: readonly string[];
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
	{ person, held, state, known, inputs, sets, shown }: Asks
): Used => {
	const { schema } = kit.resource;
	const ruled = Object.keys(useIn(schema).when);
	const chosen: Values = { ...withUnfilled(schema, typed, inputs), ...sets };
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
		values: { ...typed, ...Struct.pick(followed, read) },
		out,
		emptied,
		barred: emptied.filter(isClosed),
		needed: neededIn(schema, chosen).filter((field) => !lacks(field)),
		asked: held ? [] : requiredIn(schema, chosen),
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

export const usedAmong = (
	kit: Kit,
	all: readonly Entry[],
	{ out = [], needed = [], asked = [] }: Found,
	record: object | null
) => {
	const { schema } = kit.resource;
	const restOf = (entry: Entry) => {
		const owner = ownerOf(entry);
		return storedIn(entry, undefined, { [owner]: unusedValueOf(schema, owner) });
	};
	const isAbsent = (entry: Entry) =>
		out.includes(ownerOf(entry)) && (entry.mayBeLeftOut || restOf(entry) !== undefined);
	const absent = all.filter(isAbsent);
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
		entries: all.filter((entry) => !absent.includes(entry)).map(inUse),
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
	readonly entries: readonly Entry[];
	readonly open: readonly Entry[];
}

export const turnedIn = <P extends Problem>(
	schema: RecordSchema,
	before: Drawn,
	{ entries, open }: Drawn,
	appeared: readonly string[],
	problems: readonly P[]
) => {
	const [were, now] = [before.open, open].map((among) => among.map(ownerOf)) as [
		string[],
		string[]
	];
	const came = Object.keys(useIn(schema).when).filter(
		(field) => now.includes(field) && !were.includes(field)
	);
	const drawn = entries.map(({ field: { id } }) => id);
	return {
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
