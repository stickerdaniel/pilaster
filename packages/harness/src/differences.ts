import type { Description } from '#repo/core/internal';
import { textOf, type Right } from './case.ts';

export type Side = 'old' | 'new';
type Breach = 'beyond' | 'below';

export interface Difference {
	readonly place: string;
	readonly old: string;
	readonly new: string;
	readonly right: string | null;
	readonly breaches: { readonly [side in Side]?: Breach };
	readonly effects: ReadonlyArray<'opens' | 'closes' | 'unknown'>;
}

interface Value {
	readonly text: string;
	readonly level: number;
}

type Values = ReadonlyMap<string, Value>;
type Screen = Extract<Description, { readonly _tag: 'Screen' }>;
type Answered = Extract<Description, { readonly _tag: 'Answered' }>;
type Shown = Screen['fields'][number];

const HIDDEN: Value = { text: 'hidden', level: 0 };
const ABSENT: Value = { text: 'absent', level: 0 };
const UNTOUCHED: Value = { text: 'untouched', level: 0 };
const onlyHere = (names: readonly string[], otherIsWhole: boolean) =>
	names.length > 0
		? `${otherIsWhole ? 'only here' : 'only named here'}: ${names.join(', ')}`
		: 'no others';

const ACCESS = {
	hidden: HIDDEN,
	readOnly: { text: 'read-only', level: 1 },
	open: { text: 'open', level: 2 }
} as const satisfies Record<Shown['access'], Value>;

const weigh = (place: string, old: Value, now: Value, right?: Value): readonly Difference[] => {
	const breachOf = ({ level }: Value): Breach | undefined =>
		!right || level === right.level ? undefined : level > right.level ? 'beyond' : 'below';
	const [oldBreach, newBreach] = [breachOf(old), breachOf(now)];
	if (old.level === now.level && !oldBreach && !newBreach) return [];
	return [
		{
			place,
			old: old.text,
			new: now.text,
			right: right?.text ?? null,
			breaches: { ...(oldBreach && { old: oldBreach }), ...(newBreach && { new: newBreach }) },
			effects: now.level > old.level ? ['opens'] : now.level < old.level ? ['closes'] : []
		}
	];
};

const changed = (
	place: string,
	old: string,
	now: string,
	effects: Difference['effects'] = []
): readonly Difference[] =>
	old === now ? [] : [{ place, old, new: now, right: null, breaches: {}, effects }];

const plainName = (name: string) => (/^$|^"|, /.test(name) ? JSON.stringify(name) : name);

const numbered = <Each>(all: readonly Each[], nameOf: (each: Each) => string) => {
	const found = new Map<string, Each>();
	for (const each of all) {
		const name = plainName(nameOf(each));
		let key = name;
		for (let turn = 2; found.has(key); turn += 1) key = `${name} (${turn})`;
		found.set(key, each);
	}
	return found;
};

const namesIn = (...all: ReadonlyArray<ReadonlyMap<string, unknown>>) => [
	...new Set(all.flatMap((each) => [...each.keys()]))
];

const orderOf = (place: string, old: readonly string[], now: readonly string[]) => {
	const before = old.filter((name) => now.includes(name));
	const after = now.filter((name) => old.includes(name));
	const first = before.findIndex((name, index) => name !== after[index]);
	const last = before.findLastIndex((name, index) => name !== after[index]);
	const moved = (names: readonly string[]) => names.slice(first, last + 1).join(', ');
	return first < 0 ? [] : changed(`order of the ${place}`, moved(before), moved(after));
};

const listed = (names: readonly string[]) => [...numbered(names, (name) => name).keys()];

const among = (
	place: string,
	oldNames: readonly string[],
	newNames: readonly string[],
	whole = { old: true, new: true }
) => {
	const [old, now] = [listed(oldNames), listed(newNames)];
	const gone = old.filter((name) => !now.includes(name));
	const added = now.filter((name) => !old.includes(name));
	return changed(place, onlyHere(gone, whole.new), onlyHere(added, whole.old), [
		...(added.length > 0 ? (['opens'] as const) : []),
		...(gone.length > 0 ? (['closes'] as const) : [])
	]);
};

const offered = (kind: string, all: string, old: readonly string[], now: readonly string[]) => {
	const valuesOf = (names: readonly string[]): Values =>
		new Map(listed(names).map((name) => [name, { text: 'offered', level: 1 }]));
	const [before, after] = [valuesOf(old), valuesOf(now)];
	return [
		...namesIn(before, after).flatMap((name) =>
			weigh(`${kind} ${name}`, before.get(name) ?? ABSENT, after.get(name) ?? ABSENT)
		),
		...orderOf(all, [...before.keys()], [...after.keys()])
	];
};

const cutShort = (place: string, old: string, now: string): readonly Difference[] => [
	{ place, old, new: now, right: null, breaches: {}, effects: ['unknown'] }
];

const recordsOf = (description: Description) =>
	description._tag === 'Screen' ? description.records : null;

const recordNamesIn = (description: Description) => listed(recordsOf(description)?.ids ?? []);

const LISTED: Value = { text: 'listed', level: 1 };
const UNLISTED: Value = { text: 'not listed', level: 0 };

const listedIn = (description: Description, id: string): Value => {
	if (recordNamesIn(description).includes(id)) return LISTED;
	return recordsOf(description)?.all === false ? { text: 'not named', level: 0 } : UNLISTED;
};

const recordDifferences = (old: Description, now: Description, right: Right) => {
	const allowed = right.records && listed(right.records);
	const ids = new Set([...recordNamesIn(old), ...recordNamesIn(now), ...(allowed ?? [])]);
	return [...ids].flatMap((id) =>
		weigh(
			`record ${id}`,
			listedIn(old, id),
			listedIn(now, id),
			allowed && (allowed.includes(id) ? LISTED : UNLISTED)
		)
	);
};

const listDifferences = (old: Screen, now: Screen): readonly Difference[] => {
	const [before, after] = [old.records, now.records];
	const wholeness = (records: Screen['records']) =>
		records?.all === false ? `only the first ${records.ids.length}` : 'all';
	const sorting = (records: Screen['records']) =>
		records?.sort
			? `${records.sort.by} ${records.sort.descending ? 'descending' : 'ascending'}`
			: 'its own';
	const sorted =
		before && after ? changed('sorting of the records', sorting(before), sorting(after)) : [];
	return [
		...(before?.all === false || after?.all === false
			? cutShort('records named by the list', wholeness(before), wholeness(after))
			: []),
		...sorted,
		...(sorted.length > 0 ? [] : orderOf('records', recordNamesIn(old), recordNamesIn(now)))
	];
};

const fieldsOf = (description: Description) =>
	numbered(
		description._tag === 'Screen'
			? description.fields.filter(({ access }) => access !== 'hidden')
			: [],
		({ id }) => id
	);

const actionAt = (name: string, lens: string | null) =>
	lens === null ? `action ${name}` : `lens ${lens}: action ${name}`;

const actionsOf = (description: Description) =>
	numbered(description._tag === 'Screen' ? description.actions : [], ({ name, lens }) =>
		actionAt(name, lens)
	);

const runs = (action: Screen['actions'][number] | undefined): Value => {
	if (action?.availability === 'open') return { text: 'runs', level: 1 };
	if (action?.availability !== 'blocked') return ABSENT;
	return { text: action.reason === null ? 'blocked' : `blocked: ${action.reason}`, level: 0 };
};

const fieldRights = ({ fields = {} }: Right): Values =>
	new Map(Object.entries(fields).map(([id, access]) => [id, ACCESS[access]]));

const actionRights = ({ actions = [] }: Right): Values =>
	new Map(
		actions.map(({ name, lens, runs }) => [
			actionAt(name, lens),
			runs ? { text: 'runs', level: 1 } : { text: 'does not run', level: 0 }
		])
	);

const inputDifferences = (place: string, old: Shown, now: Shown) => {
	const needed = ({ optional }: Shown) => (optional ? 'optional' : 'required');
	const whole = ({ allChoices }: Shown) => (allChoices ? 'all listed' : 'cut short');
	return [
		...changed(`${place}, needed`, needed(old), needed(now)),
		...among(`${place}, choices`, old.choices, now.choices, {
			old: old.allChoices,
			new: now.allChoices
		}),
		...orderOf(`choices of ${place}`, listed(old.choices), listed(now.choices)),
		...(old.allChoices && now.allChoices
			? []
			: cutShort(`${place}, list of choices`, whole(old), whole(now)))
	];
};

const labelDifferences = (place: string, old: Shown['labels'] = {}, now: Shown['labels'] = {}) =>
	Object.entries(old).flatMap(([choice, was]) =>
		changed(`${place}, label of ${choice}`, was, now[choice] ?? was)
	);

const attributeDifferences = (place: string, old: Shown, now: Shown) => {
	const sorts = ({ sortable }: Shown): Value =>
		sortable ? { text: 'sortable', level: 1 } : { text: 'not sortable', level: 0 };
	return [
		...changed(`${place}, title`, old.title, now.title),
		...changed(`${place}, kind`, old.kind, now.kind),
		...offered(
			`${place}, language`,
			`languages of ${place}`,
			old.languages ?? [],
			now.languages ?? []
		),
		...labelDifferences(place, old.labels, now.labels),
		...changed(`${place}, placement`, old.placement, now.placement),
		...changed(`${place}, relation`, old.relation ?? 'none', now.relation ?? 'none'),
		...weigh(`${place}, sorting`, sorts(old), sorts(now)),
		...(old.access === 'open' && now.access === 'open' ? inputDifferences(place, old, now) : [])
	];
};

const fieldDifferences = (old: Screen, now: Screen, rights: Values) => {
	const [before, after] = [fieldsOf(old), fieldsOf(now)];
	return [
		...namesIn(before, after, rights).flatMap((id) => {
			const [was, is] = [before.get(id), after.get(id)];
			const place = `field ${id}`;
			return [
				...weigh(
					place,
					ACCESS[was?.access ?? 'hidden'],
					ACCESS[is?.access ?? 'hidden'],
					rights.get(id)
				),
				...(was && is ? attributeDifferences(place, was, is) : [])
			];
		}),
		...orderOf('fields', [...before.keys()], [...after.keys()]),
		...orderOf('groups', old.groups ?? [], now.groups ?? [])
	];
};

const actionDifferences = (old: Screen, now: Screen, rights: Values) => {
	const [before, after] = [actionsOf(old), actionsOf(now)];
	return namesIn(before, after, rights).flatMap((place) => {
		const [was, is] = [before.get(place), after.get(place)];
		const run = weigh(place, runs(was), runs(is), rights.get(place));
		if (!was || !is || was.availability === 'absent' || is.availability === 'absent') return run;
		const bothSayWhy = run.length === 0 && was.reason !== null && is.reason !== null;
		return [
			...run,
			...(bothSayWhy ? changed(`${place}, reason`, was.reason, is.reason) : []),
			...changed(`${place}, runs on`, was.context, is.context),
			...(was.answers && is.answers
				? changed(`${place}, answers with`, was.answers, is.answers)
				: [])
		];
	});
};

const listShownDifferences = (old: Screen, now: Screen) => [
	...offered(
		'list',
		'lists',
		old.lists.map(({ name }) => name),
		now.lists.map(({ name }) => name)
	),
	...old.lists.flatMap((before) => {
		const after = now.lists.find(({ name }) => name === before.name);
		if (!after) return [];
		const place = `columns of the list ${plainName(before.name)}`;
		const [was, is] = [before, after].map(
			({ resource, through }) => `${resource} through ${through}`
		) as [string, string];
		return [
			...changed(`records of the list ${plainName(before.name)}`, was, is),
			...among(place, before.fields, after.fields),
			...orderOf(place, listed(before.fields), listed(after.fields))
		];
	})
];

const linkDifferences = ({ links: old = [] }: Screen, { links: now = [] }: Screen) => [
	...offered(
		'link',
		'links',
		old.map(({ title }) => title),
		now.map(({ title }) => title)
	),
	...old.flatMap(({ title, href, opens }) => {
		const after = now.find((link) => link.title === title);
		if (!after) return [];
		const place = `link ${plainName(title)}`;
		return [
			...changed(`${place}, target`, href, after.href),
			...changed(`${place}, opens`, opens, after.opens)
		];
	})
];

const screenDifferences = (old: Screen, now: Screen, right: Right) => [
	...recordDifferences(old, now, right),
	...listDifferences(old, now),
	...fieldDifferences(old, now, fieldRights(right)),
	...actionDifferences(old, now, actionRights(right)),
	...linkDifferences(old, now),
	...offered('filter', 'filters', old.filters, now.filters),
	...offered('lens', 'lenses', old.lenses, now.lenses),
	...offered('metric', 'metrics', old.metrics, now.metrics),
	...listShownDifferences(old, now)
];

type Saved = Answered['changed'][number];

const savedValues = ({ values }: Saved) =>
	new Map(Object.entries(values).map(([id, value]) => [id, textOf(value)]));

const saved = (row: Saved | undefined): Value => {
	if (!row) return UNTOUCHED;
	const values = [...savedValues(row)].toSorted(([a], [b]) => (a < b ? -1 : 1));
	const text = values.map(([id, value]) => `${id} ${value}`).join(', ');
	return { text: text ? `${row.how}: ${text}` : row.how, level: 1 };
};

const answerDifferences = (old: Answered, now: Answered) => {
	const rowsOf = ({ changed }: Answered) =>
		numbered(changed, ({ resource, id }) => `${resource} ${id}`);
	const refersTo = ({ response }: Answered) =>
		response.refers.map(({ resource, id }) => `${resource} ${id}`);
	const [before, after] = [rowsOf(old), rowsOf(now)];
	return [
		...changed('answer', old.response.kind, now.response.kind),
		...among('answer refers to', refersTo(old), refersTo(now)),
		...namesIn(before, after).flatMap((name) => {
			const [was, is] = [before.get(name), after.get(name)];
			const place = `saved ${name}`;
			if (!was || !is) return weigh(place, saved(was), saved(is));
			if (was.how !== is.how) return changed(place, saved(was).text, saved(is).text);
			const [oldValues, newValues] = [savedValues(was), savedValues(is)];
			return namesIn(oldValues, newValues).flatMap((id) =>
				changed(
					`${place}, ${id}`,
					oldValues.get(id) ?? UNTOUCHED.text,
					newValues.get(id) ?? UNTOUCHED.text
				)
			);
		})
	];
};

const accessTo = (description: Description): Value =>
	description._tag === 'Refused'
		? { text: `refused: ${description.reason}`, level: 0 }
		: { text: description._tag === 'Screen' ? 'shown' : 'done', level: 1 };

const breachesOfTheShown = (old: Description, now: Description, right: Right) => {
	const shown: Side = old._tag === 'Refused' ? 'new' : 'old';
	const [fields, actions] = [fieldRights(right), actionRights(right)];
	const field = (description: Description, id: string) =>
		ACCESS[fieldsOf(description).get(id)?.access ?? 'hidden'];
	const action = (description: Description, place: string) =>
		runs(actionsOf(description).get(place));
	return [
		...namesIn(fields).flatMap((id) =>
			weigh(`field ${id}`, field(old, id), field(now, id), fields.get(id))
		),
		...namesIn(actions).flatMap((place) =>
			weigh(place, action(old, place), action(now, place), actions.get(place))
		),
		...(right.records ? recordDifferences(old, now, right) : [])
	].filter(({ breaches }) => breaches[shown]);
};

export const differencesBetween = (
	old: Description,
	now: Description,
	right?: Right
): readonly Difference[] => {
	const allowed = right && {
		text: right.allows ? 'allowed' : 'refused',
		level: right.allows ? 1 : 0
	};
	const access = weigh('access', accessTo(old), accessTo(now), allowed);
	const rights = right?.allows ? right : { allows: true };
	if (old._tag === 'Refused' && now._tag === 'Refused')
		return access.length > 0 ? access : changed('reason of the refusal', old.reason, now.reason);
	if (old._tag === 'Screen' && now._tag === 'Screen')
		return [...access, ...screenDifferences(old, now, rights)];
	if (old._tag === 'Answered' && now._tag === 'Answered')
		return [...access, ...answerDifferences(old, now)];
	const shown = old._tag === 'Screen' || now._tag === 'Screen';
	return [...access, ...(shown ? breachesOfTheShown(old, now, rights) : [])];
};
