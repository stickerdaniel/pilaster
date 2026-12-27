import { decoded } from './entities.ts';
import { tagAt, type Tag } from './tag.ts';

const KEPT = [
	...(['p', 'div', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'br', 'hr'] as const),
	...(['b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'code', 'a'] as const)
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
	...listed('dir menu', 'ul'),
	...listed('del strike', 's'),
	...listed(
		'address article aside caption center dd details dl dt fieldset figcaption figure footer form header hgroup legend main nav section summary table td th',
		'div'
	)
]);
const WITHIN_A_LINE = new Set<Drawn>('b strong i em u s sub sup code a'.split(' ') as Drawn[]);
const WITHOUT_TEXT = new Set('audio canvas math noscript select svg template video'.split(' '));
const WITHOUT_TAGS = new Set('iframe noembed noframes script style textarea title'.split(' '));

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
const DRAWINGS = ['math', 'svg'];
const SEALED = ['noscript', 'table', 'template'];

interface Rule {
	readonly ends: readonly string[];
	readonly within?: readonly string[];
}
const CELL: Rule = { ends: ['td', 'th'] };
const TERM: Rule = { ends: ['dt', 'dd'], within: ['dl'] };
const PARAGRAPH: Rule = { ends: ['p'] };
const RULES: ReadonlyMap<string, Rule> = new Map([
	['a', { ends: ['a'] }],
	['li', { ends: ['li'], within: ['ul', 'ol', 'dir', 'menu'] }],
	['dt', TERM],
	['dd', TERM],
	['td', CELL],
	['th', CELL]
]);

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
	readonly drawn?: Drawn;
	readonly parts: Part[] | undefined;
}

const treeOf = ({ tags, characters }: (typeof MOST)[Extent]) => {
	const parts: Part[] = [];
	const open: Open[] = [];
	let [tagsLeft, charactersLeft] = [tags, characters];
	const here = () => (open.length === 0 ? parts : open.at(-1)?.parts);

	const leave = ({ ends, within = [] }: Rule) => {
		const stops = [...ends, ...within, ...SEALED];
		const at = open.findLastIndex(({ name }) => stops.includes(name));
		const isOpen = ends.includes(open[at]?.name ?? '');
		if (isOpen) open.length = at;
		return isOpen;
	};

	const leaveDrawing = () => {
		const at = open.findIndex(({ name }) => DRAWINGS.includes(name));
		if (at >= 0) open.length = at;
	};

	const draw = (tag: Drawn, href?: string) => {
		const into = here();
		if (!into) return undefined;
		const inside: Part[] = [];
		into.push({ tag, href, parts: inside });
		tagsLeft -= 1;
		return inside;
	};

	const startLine = () => {
		const before = here()?.at(-1);
		if (typeof before === 'string' || before?.tag !== 'br') draw('br');
	};

	const leaveOut = (name: string) => {
		if (here() || open.length < DEEPEST) open.push({ name, parts: undefined });
	};

	return {
		parts,
		isFull: () => tagsLeft < 0 || charactersLeft < 0,
		write: (text: string) => {
			const into = here();
			if (!into) return;
			const whole = decoded(text, charactersLeft);
			const said = whole.slice(0, charactersLeft);
			const before = into.at(-1);
			if (typeof before === 'string') into[into.length - 1] = before + said;
			else if (said) into.push(said);
			if (whole.length > charactersLeft || /\S/.test(whole)) charactersLeft -= whole.length;
		},
		enter: ({ name, href, isEmpty }: Tag) => {
			if (WITHOUT_TEXT.has(name) && !isEmpty) leaveOut(name);
			const drawn = DRAWN.get(name);
			if (!drawn) return;
			if (drawn !== 'a') leaveDrawing();
			const rule = RULES.get(name);
			if (rule) leave(rule);
			const isWithinALine = WITHIN_A_LINE.has(drawn);
			if (!isWithinALine && drawn !== 'br') leave(PARAGRAPH);
			if (drawn === 'br' || drawn === 'hr') draw(drawn);
			else if (open.length < DEEPEST) {
				const address = drawn === 'a' ? addressOf(href) : undefined;
				const hasNoEffect =
					(drawn === 'a' && address === undefined) ||
					(isWithinALine && open.some((each) => each.drawn === drawn));
				open.push(
					hasNoEffect ? { name, parts: here() } : { name, drawn, parts: draw(drawn, address) }
				);
			} else if (!isWithinALine) startLine();
		},
		leave: (name: string) => {
			const ends = HEADINGS.includes(name) ? HEADINGS : [name];
			const wasOpen = leave({ ...RULES.get(name), ends });
			if (name === 'p' && !wasOpen) draw('p');
		}
	};
};

const find = (markup: string, pattern: RegExp, from: number) => {
	const each = new RegExp(pattern, 'gi');
	each.lastIndex = from;
	const [found] = each.exec(markup) ?? [];
	return found === undefined
		? { start: markup.length, end: markup.length }
		: { start: each.lastIndex - found.length, end: each.lastIndex };
};

export const clean = (markup: string, extent: Extent) => {
	const tree = treeOf(MOST[extent]);
	let at = 0;

	const meet = (tag: Tag) => {
		const { name, closes, isEmpty, end } = tag;
		if (WITHOUT_TAGS.has(name) && !closes && !isEmpty)
			return find(markup, new RegExp(`</${name}(?=[\\s/>])`), end).start;
		if (closes && name !== 'br') tree.leave(name);
		else tree.enter(tag);
		const line = name === 'pre' && !closes && /^\r?\n/.exec(markup.slice(end, end + 2));
		return line ? end + line[0].length : end;
	};

	while (at < markup.length && !tree.isFull()) {
		const start = markup.indexOf('<', at);
		const text = markup.slice(at, start < 0 ? markup.length : start);
		tree.write(text);
		at += text.length;
		if (start < 0 || tree.isFull()) break;
		const tag = tagAt(markup, at);
		if (tag) at = meet(tag);
		else if (markup.startsWith('<!--', at)) at = find(markup, /--!?>/, at + 2).end;
		else if (/[!?/]/.test(markup[at + 1] ?? '')) at = find(markup, />/, at).end;
		else {
			tree.write('<');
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
