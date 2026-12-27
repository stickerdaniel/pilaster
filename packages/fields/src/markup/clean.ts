import { decoded } from './entities.ts';
import { tagAt, type Tag } from './tag.ts';

const KEPT = [
	...(['p', 'div', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'br', 'hr'] as const),
	...(['b', 'strong', 'i', 'em', 'u', 's', 'code', 'a'] as const)
];
type Drawn = (typeof KEPT)[number];

interface Marked {
	readonly tag: Drawn;
	readonly href: string | undefined;
	readonly parts: readonly Part[];
}
export type Part = string | Marked;

const listed = <As extends Drawn>(names: string, drawn: As) =>
	names.split(' ').map((name) => [name, drawn] as const);

const DRAWN: ReadonlyMap<string, Drawn> = new Map<string, Drawn>([
	...KEPT.map((tag) => [tag, tag] as const),
	...listed('h1', 'h2'),
	...listed('h5 h6', 'h4'),
	...listed('del strike', 's'),
	...listed(
		'address article aside caption center dd details dl dt figcaption figure footer form header main nav section summary table td th',
		'div'
	)
]);
const WITHIN_A_LINE = new Set<Drawn>(['b', 'strong', 'i', 'em', 'u', 's', 'code', 'a']);
const WITHOUT_TEXT = new Set(
	'audio button canvas math noscript object select svg template video'.split(' ')
);
const WITHOUT_TAGS = new Set('iframe noembed noframes script style textarea title'.split(' '));

interface Rule {
	readonly ends: readonly string[];
	readonly within: readonly string[];
}
const CELL: Rule = { ends: ['td', 'th'], within: ['table'] };
const TERM: Rule = { ends: ['dt', 'dd'], within: ['dl', 'table'] };
const RULES: ReadonlyMap<string, Rule> = new Map([
	['a', { ends: ['a'], within: ['table'] }],
	['li', { ends: ['li'], within: ['ul', 'ol', 'table'] }],
	['dt', TERM],
	['dd', TERM],
	['tr', CELL],
	['td', CELL],
	['th', CELL]
]);
const PARAGRAPH: Rule = { ends: ['p'], within: ['table'] };

const SCHEMES = ['https:', 'http:', 'mailto:'];
const LONGEST_ADDRESS = 2000;
const DEEPEST = 100;
const MOST = {
	start: { tags: 1000, characters: 2000 },
	whole: { tags: 5000, characters: Infinity }
};
export type Extent = keyof typeof MOST;
const CUT = 'The rest of this text has too many tags to show here.';

const addressOf = (href = '') => {
	const address = decoded(href);
	if (address.length > LONGEST_ADDRESS || !URL.canParse(address)) return undefined;
	const { href: whole, protocol } = new URL(address);
	return SCHEMES.includes(protocol) ? whole : undefined;
};

interface Open {
	readonly name: string;
	readonly drawn: Drawn | undefined;
	readonly parts: Part[];
}

const treeOf = ({ tags, characters }: (typeof MOST)[Extent]) => {
	const parts: Part[] = [];
	const open: Open[] = [];
	let [tagsLeft, charactersLeft] = [tags, characters];
	const here = () => open.at(-1)?.parts ?? parts;

	const leave = ({ ends, within }: Rule) => {
		const at = open.findLastIndex(({ name }) => ends.includes(name) || within.includes(name));
		if (ends.includes(open[at]?.name ?? '')) open.length = at;
	};

	const draw = (tag: Drawn, href?: string) => {
		const inside: Part[] = [];
		here().push({ tag, href, parts: inside });
		tagsLeft -= 1;
		return inside;
	};

	return {
		parts,
		isFull: () => tagsLeft < 0 || charactersLeft < 0,
		write: (text: string) => {
			const into = here();
			const before = into.at(-1);
			const said = text.slice(0, charactersLeft);
			if (typeof before === 'string') into[into.length - 1] = before + said;
			else if (said) into.push(said);
			charactersLeft -= text.length;
		},
		enter: ({ name, href }: Tag) => {
			const rule = RULES.get(name);
			if (rule) leave(rule);
			const drawn = DRAWN.get(name);
			if (!drawn) return;
			const isWithinALine = WITHIN_A_LINE.has(drawn);
			if (!isWithinALine && drawn !== 'br') leave(PARAGRAPH);
			if (drawn === 'br' || drawn === 'hr') draw(drawn);
			else if (open.length < DEEPEST) {
				const address = drawn === 'a' ? addressOf(href) : undefined;
				const hasNoEffect =
					(drawn === 'a' && address === undefined) ||
					(isWithinALine && open.some((each) => each.drawn === drawn));
				open.push(
					hasNoEffect
						? { name, drawn: undefined, parts: here() }
						: { name, drawn, parts: draw(drawn, address) }
				);
			}
		},
		leave: (name: string) =>
			leave({ ends: [name], within: RULES.get(name)?.within ?? PARAGRAPH.within })
	};
};

const after = (markup: string, end: string, from: number) => {
	const at = markup.indexOf(end, from);
	return at < 0 ? markup.length : at + end.length;
};

const endOfText = (markup: string, { name, end }: Tag) => {
	const close = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
	close.lastIndex = end;
	return close.exec(markup)?.index ?? markup.length;
};

export const clean = (markup: string, extent: Extent) => {
	const tree = treeOf(MOST[extent]);
	let at = 0;
	let dropped = { name: '', times: 0 };

	const meet = (tag: Tag) => {
		const { name, closes, isEmpty, end } = tag;
		if (WITHOUT_TAGS.has(name) && !closes && !isEmpty) return endOfText(markup, tag);
		if (dropped.times > 0) {
			const step = closes ? -1 : Number(!isEmpty);
			if (name === dropped.name) dropped = { name, times: dropped.times + step };
		} else if (closes && name !== 'br') tree.leave(name);
		else if (WITHOUT_TEXT.has(name)) dropped = { name, times: Number(!isEmpty) };
		else tree.enter(tag);
		const line = name === 'pre' && !closes && /^\r?\n/.exec(markup.slice(end, end + 2));
		return line ? end + line[0].length : end;
	};

	while (at < markup.length && !tree.isFull()) {
		const start = markup.indexOf('<', at);
		const text = markup.slice(at, start < 0 ? markup.length : start);
		if (dropped.times === 0) tree.write(decoded(text));
		at += text.length;
		if (start < 0 || tree.isFull()) break;
		const tag = tagAt(markup, at);
		if (tag) at = meet(tag);
		else if (markup.startsWith('<!--', at)) at = after(markup, '-->', at + 2);
		else if (/[!?/]/.test(markup[at + 1] ?? '')) at = after(markup, '>', at);
		else {
			if (dropped.times === 0) tree.write('<');
			at += 1;
		}
	}
	const isCut = tree.isFull();
	if (isCut && extent === 'whole') tree.parts.push({ tag: 'p', href: undefined, parts: [CUT] });
	return { parts: tree.parts as readonly Part[], isCut };
};

const spaced = (parts: readonly Part[]): string =>
	parts
		.map((part) => {
			if (typeof part === 'string') return part;
			const words = spaced(part.parts);
			return WITHIN_A_LINE.has(part.tag) ? words : ` ${words} `;
		})
		.join('');

export const wordsIn = (parts: readonly Part[]) => spaced(parts).replace(/\s+/g, ' ').trim();
