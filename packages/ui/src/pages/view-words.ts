import { LIST_PLACE, type TeamView } from '#repo/core/internal';
import { clockTime, isSameDay, pastDay } from '#repo/fields/internal';
import { entryOf, entryWords, type Names } from '../filters/filter-words.ts';
import { capital, type Kit } from './kit.ts';
import { filterIn, type Difference, type Line, type Whole } from './view-merge.ts';
import { listed } from './view-store.ts';

export const savedText = ({ savedBy, savedAt }: TeamView) =>
	`Shared, saved ${savedBy === null ? '' : `by ${savedBy} `}on ${pastDay(savedAt, Date.now())}`;

export const nameOf = ({ savedBy }: TeamView) => savedBy ?? 'Somebody';

export const momentOf = ({ savedAt }: TeamView) =>
	isSameDay(savedAt, Date.now())
		? `at ${clockTime(savedAt)}`
		: `on ${pastDay(savedAt, Date.now())}`;

export const whyClosed = ({ whole, noun }: Kit, mayShare: boolean) => {
	if (mayShare) return 'A part of it is closed to you, so you cannot change it.';
	return whole.sharesViews === whole.update?.right
		? `Only people who may edit ${noun.other} can change it.`
		: `Only people who may share views of ${noun.other} can change it.`;
};

const NOT_SET = 'not set';

export const orderNamed = (kit: Kit, { by, descending }: NonNullable<Whole['sort']>) => {
	if (kit.whole.ordered && by === LIST_PLACE)
		return { inText: 'the own order', alone: 'Own order' };
	const { title } = kit.field(by);
	return {
		inText: `the order by ${title.toLowerCase()}`,
		alone: `${title}, ${descending ? 'descending' : 'ascending'}`
	};
};

export const linesOf = (
	kit: Kit,
	{
		saved,
		mine,
		differences
	}: { readonly saved: Whole; readonly mine: Whole; readonly differences: readonly Difference[] },
	names: Names
): readonly Line[] =>
	differences.map(({ key, ...sides }) => {
		const field = filterIn(key);
		const title = (id: string) => kit.field(id).title;
		const wordsIn = (side: Whole, other: Whole) => {
			if (field !== undefined)
				return side.filters[field] === undefined
					? NOT_SET
					: entryWords(kit, entryOf(kit, field), { [field]: side.filters[field] }, names) ||
							'another value';
			if (key === 'search') return side.search === '' ? NOT_SET : `"${side.search}"`;
			if (key === 'sort')
				return side.sort ? orderNamed(kit, side.sort).alone : 'as the list starts';
			const missing = (a: Whole, b: Whole) =>
				a.columns.filter((id) => !b.columns.includes(id)).map(title);
			return [
				...missing(side, other).map((name) => `with ${name}`),
				...missing(other, side).map((name) => `without ${name}`)
			].join(', ');
		};
		const theirs = wordsIn(saved, mine);
		const others: Readonly<Record<string, string>> = {
			sort: 'its order',
			columns: 'its columns'
		};
		return {
			key,
			...sides,
			title: field === undefined ? capital(key === 'sort' ? 'order' : key) : kit.filterTitle(field),
			theirs,
			mine: wordsIn(mine, saved),
			lost: others[key] ?? (theirs === NOT_SET ? '' : `"${theirs}"`)
		};
	});

export const lostText = (lines: readonly Line[], taken: readonly string[], by: string) => {
	const over = lines.filter(({ key }) => taken.includes(key));
	const lost = over.flatMap(({ lost }) => (lost === '' ? [] : [lost]));
	const keepsRest = over.length < lines.length;
	if (over.length === 0) return `The team will keep the view of ${by}.`;
	if (!keepsRest && over.length > 1 && over.every(({ isTheirs }) => isTheirs))
		return `The team will lose all ${over.length} changes of ${by}.`;
	if (lost.length === 0) return 'The team will get your values and lose none.';
	return `The team will lose ${listed(lost)}${keepsRest ? ' and keep the rest' : ''}.`;
};

export const whoText = (lines: readonly Line[], by: string) => {
	const namesOf = (isIn: (line: Line) => boolean) => lines.filter(isIn).map(({ title }) => title);
	const [both, theirs, mine] = [
		namesOf(({ isMine, isTheirs }) => isMine && isTheirs),
		namesOf(({ isMine }) => !isMine),
		namesOf(({ isTheirs }) => !isTheirs)
	];
	return [
		both.length > 0 && `You both changed ${listed(both)}.`,
		theirs.length > 0 &&
			`Only ${by} changed ${mine.length === 0 && both.length > 0 ? 'the rest' : listed(theirs)}.`,
		mine.length > 0 && `Only you changed ${listed(mine)}.`,
		'Your ticked values will replace the saved ones.'
	]
		.filter((part) => part !== false)
		.join(' ');
};
